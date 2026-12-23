import { and, asc, desc, eq, inArray, like, sql } from "drizzle-orm";
import { db } from "@/db";
import { campaigns, jobs, leads, messages } from "@/db/schema";
import { logEvent } from "./agent";
import { hasUsableKey } from "./gemini";
import { huntingCampaignIds, recoverStaleJobs, runHuntJob } from "./jobs";
import { AiUnavailableError, DailyCapError, SendConfigError, composeDraft, sendMessage, sentToday } from "./outreach";
import { getSetting, setSetting, type AutopilotSettings } from "./settings";

/**
 * The autopilot runs TWO independent loops while the app is up, over every ACTIVE campaign:
 *
 *   HUNT loop (every `cycleMinutes`)  discover & qualify new leads — several campaigns in parallel.
 *   SEND loop (every few seconds)     follow-ups + first emails to ready leads — never waits for a hunt.
 *
 * Keeping them apart is what makes several campaigns work side by side: a long (or slow, or rate-limited)
 * hunt can no longer hold the emails back, and a stuck Gemini quota can no longer stop the hunt.
 *
 * Multi-campaign behaviour:
 *  - discovery runs for several campaigns IN PARALLEL each cycle (the scan budget is shared between them),
 *  - every campaign has its own email budget per cycle window and email slots are handed out round-robin,
 *    so one busy campaign can never starve the others,
 *  - every campaign can have its own daily send quota and can be forced to "drafts only",
 *  - the same business / address is never contacted twice, even through two different campaigns.
 * Everything is small and rate-limited so it stays inside the free tiers of Brevo and Gemini.
 */

type Locks = {
  __stockmixTicker?: NodeJS.Timeout;
  /** hunt cycle in progress (+ when it started, to detect a hung one) */
  __stockmixRunning?: boolean;
  __stockmixRunningSince?: number;
  /** send round in progress */
  __stockmixSending?: boolean;
  __stockmixSendingSince?: number;
  /** don't try to send before this moment (Gemini rate-limited / Brevo misconfigured) */
  __stockmixBackoff?: { until: number; note: string } | null;
  /** leads whose email is being written/sent right now — never handled twice */
  __stockmixInflight?: Set<number>;
  __stockmixSendState?: string;
  __stockmixRotation?: number;
};
const g = globalThis as typeof globalThis & Locks;

const TICK_MS = 15_000;
/** A campaign stops discovering while this many of its leads are still waiting to be contacted. */
const BACKLOG_PAUSE = 150;
/** How many campaigns are hunted simultaneously in one cycle (the rest take turns in later cycles). */
const MAX_PARALLEL_HUNTS = 3;
/** A hunt that runs longer than this is told to stop so it can never freeze the whole autopilot. */
const HUNT_DEADLINE_MS = 25 * 60_000;
/** One lead's "write + send" step may take at most this long. */
const STEP_TIMEOUT_MS = 5 * 60_000;
/** Safety net: a lock older than this is considered leaked by a crashed task. */
const STALE_LOCK_MS = 3 * 60 * 60_000;

type Campaign = typeof campaigns.$inferSelect;
type Lead = typeof leads.$inferSelect;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const inflight = () => (g.__stockmixInflight ??= new Set<number>());

const huntLocked = () => !!g.__stockmixRunning && Date.now() - (g.__stockmixRunningSince ?? 0) < STALE_LOCK_MS;
const sendLocked = () => !!g.__stockmixSending && Date.now() - (g.__stockmixSendingSince ?? 0) < STALE_LOCK_MS;

export function isCycleRunning() {
  return huntLocked();
}
export function isSending() {
  return sendLocked();
}

async function setPhase(phase: string | null) {
  await setSetting("autopilot", { phase });
}

/** Writes the sender's live state, skipping the write when nothing changed. */
async function setSendState(sendPhase: string | null, sendNote: string | null, extra: Partial<AutopilotSettings> = {}) {
  const key = JSON.stringify([sendPhase, sendNote, extra.lastSendAt ?? null]);
  if (key === g.__stockmixSendState) return;
  g.__stockmixSendState = key;
  await setSetting("autopilot", { sendPhase, sendNote, ...extra });
}

async function stillEnabled() {
  return (await getSetting("autopilot")).enabled;
}

function inSendWindow(ap: AutopilotSettings) {
  if (ap.windowStart === ap.windowEnd) return true;
  const h = new Date().getHours();
  return ap.windowStart < ap.windowEnd ? h >= ap.windowStart && h < ap.windowEnd : h >= ap.windowStart || h < ap.windowEnd;
}

const activeCampaigns = () => db.select().from(campaigns).where(eq(campaigns.status, "active")).orderBy(asc(campaigns.id));

/**
 * The lead has at least one address we may still write to: well-formed, not on the do-not-contact list and
 * not already emailed (by ANY campaign). Without this check, leads whose addresses are all used up stay at the
 * top of the queue forever and silently block every lead behind them — the classic "it stopped sending" bug
 * as soon as two campaigns find the same businesses.
 */
const hasUsableEmail = sql`exists (
  select 1 from jsonb_array_elements_text(${leads.emails}) as e(addr)
  where lower(btrim(e.addr)) ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]{2,}$'
    and not exists (select 1 from suppression s where s.email = lower(btrim(e.addr)))
    and not exists (select 1 from messages mx where mx.to_email = lower(btrim(e.addr)) and mx.status = 'sent')
)`;

/** Qualified leads with a usable email that we haven't successfully contacted yet. */
function freshWhere(campaignIds: number[], forDrafts: boolean) {
  return and(
    inArray(leads.campaignId, campaignIds),
    eq(leads.qualified, true),
    inArray(leads.pipeline, ["new", "shortlisted"]),
    hasUsableEmail,
    sql`not exists (select 1 from messages m where m.lead_id = ${leads.id} and m.status = 'sent')`,
    // never pitch the same business through two campaigns
    sql`not exists (select 1 from leads l2 join messages m2 on m2.lead_id = l2.id where l2.domain = ${leads.domain} and l2.id <> ${leads.id} and m2.status = 'sent')`,
    sql`(select count(*) from messages m where m.lead_id = ${leads.id} and m.status = 'failed') < 2`,
    forDrafts ? sql`not exists (select 1 from messages m where m.lead_id = ${leads.id} and m.status = 'draft')` : undefined,
  );
}

/** Contacted leads whose follow-up is due (campaign.follow_up_days elapsed, still under max_follow_ups, no reply). */
function followUpWhere(campaignIds: number[], forDrafts: boolean) {
  return and(
    inArray(leads.campaignId, campaignIds),
    eq(leads.pipeline, "contacted"),
    sql`exists (select 1 from campaigns c where c.id = ${leads.campaignId} and c.follow_up_days > 0
      and (select count(*) from messages m where m.lead_id = ${leads.id} and m.status = 'sent') between 1 and c.max_follow_ups
      and (select max(m.sent_at) from messages m where m.lead_id = ${leads.id} and m.status = 'sent') < now() - (c.follow_up_days || ' days')::interval)`,
    // the address we wrote to first must not have been blocked since (otherwise the lead would clog the queue)
    sql`not exists (select 1 from suppression s where s.email = (select m.to_email from messages m where m.lead_id = ${leads.id} and m.status = 'sent' order by m.sent_at desc limit 1))`,
    sql`(select count(*) from messages m where m.lead_id = ${leads.id} and m.status = 'failed') < 3`,
    forDrafts ? sql`not exists (select 1 from messages m where m.lead_id = ${leads.id} and m.status = 'draft')` : undefined,
  );
}

/** Leads waiting for a first email, per active campaign. */
async function readyByCampaign(ids: number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  if (!ids.length) return out;
  const rows = await db.select({ id: leads.campaignId, n: sql<number>`count(*)::int` }).from(leads).where(freshWhere(ids, false)).groupBy(leads.campaignId);
  for (const r of rows) out.set(r.id, r.n);
  return out;
}

export async function readyLeadCount(): Promise<number> {
  const active = await activeCampaigns();
  const map = await readyByCampaign(active.map((c) => c.id));
  return [...map.values()].reduce((a, b) => a + b, 0);
}

async function sentTodayByCampaign(): Promise<Map<number, number>> {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const rows = await db
    .select({ id: messages.campaignId, n: sql<number>`count(*)::int` })
    .from(messages)
    .where(and(eq(messages.status, "sent"), sql`${messages.sentAt} >= ${start}`))
    .groupBy(messages.campaignId);
  return new Map(rows.map((r) => [r.id, r.n]));
}

/** What each campaign already did inside the current cycle window (emails sent, or drafts written for review campaigns). */
async function windowUsage(minutes: number): Promise<{ sent: Map<number, number>; drafted: Map<number, number> }> {
  const since = new Date(Date.now() - minutes * 60_000);
  const [sent, drafted] = await Promise.all([
    db
      .select({ id: messages.campaignId, n: sql<number>`count(*)::int` })
      .from(messages)
      .where(and(eq(messages.status, "sent"), eq(messages.auto, true), sql`${messages.sentAt} >= ${since}`))
      .groupBy(messages.campaignId),
    db
      .select({ id: messages.campaignId, n: sql<number>`count(*)::int` })
      .from(messages)
      .where(and(sql`${messages.status} <> 'failed'`, sql`${messages.createdAt} >= ${since}`))
      .groupBy(messages.campaignId),
  ]);
  return { sent: new Map(sent.map((r) => [r.id, r.n])), drafted: new Map(drafted.map((r) => [r.id, r.n])) };
}

type Lane = { c: Campaign; draft: boolean; quota: number; allow: number; queue: { lead: Lead; follow: boolean }[] };

const withTimeout = <T,>(p: Promise<T>, ms: number, what: string) =>
  new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${what} timed out`)), ms);
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e) => (clearTimeout(t), reject(e)),
    );
  });

/**
 * One outreach round. Every active campaign gets its own "lane" (its follow-ups first, then its best fresh leads) with
 * its own budget of `sendsPerCycle` per cycle window; capacity is dealt out one lead per lane at a time, so campaigns
 * share the Brevo / Gemini limits fairly. Runs on its own timer, completely independent of hunting.
 */
async function outreachRound(): Promise<void> {
  const ap = await getSetting("autopilot");
  if (!ap.enabled) return;

  const backoff = g.__stockmixBackoff;
  if (backoff && backoff.until > Date.now()) return; // note is already published
  g.__stockmixBackoff = null;

  const active = await activeCampaigns();
  if (!active.length) {
    await setSendState(null, null);
    return;
  }

  const isDraft = (c: Campaign) => ap.mode === "draft" || c.reviewFirst;
  const notes: string[] = [];

  // delivery pre-checks only matter for campaigns that really send
  let sendRoom = 0;
  let sendBlocked: string | null = null;
  if (active.some((c) => !isDraft(c))) {
    const brevo = await getSetting("brevo");
    if (!brevo.apiKey || !brevo.senderEmail) sendBlocked = "Email delivery not configured";
    else if (!inSendWindow(ap)) sendBlocked = `Outside send window (${ap.windowStart}:00–${ap.windowEnd}:00)`;
    else {
      const room = brevo.dailyCap - (await sentToday());
      if (room <= 0) sendBlocked = `Daily cap of ${brevo.dailyCap} reached`;
      else sendRoom = room;
    }
  }

  const [today, usage] = await Promise.all([sentTodayByCampaign(), windowUsage(ap.cycleMinutes)]);
  const lanes: Lane[] = [];
  let blockedWithLeads = false;
  for (const c of active) {
    const draft = isDraft(c);
    if (!draft && sendBlocked) {
      blockedWithLeads ||= (await readyByCampaign([c.id])).get(c.id) !== undefined;
      continue;
    }
    const quota = draft || c.dailyCap <= 0 ? Infinity : c.dailyCap - (today.get(c.id) ?? 0);
    if (quota <= 0) {
      notes.push(`“${c.name}” reached its daily limit of ${c.dailyCap}`);
      continue;
    }
    const used = (draft ? usage.drafted : usage.sent).get(c.id) ?? 0;
    const allow = ap.sendsPerCycle - used; // every campaign has its own budget per cycle window
    if (allow <= 0) continue;
    const [followUps, fresh] = await Promise.all([
      db.select().from(leads).where(followUpWhere([c.id], draft)).orderBy(desc(leads.leadScore)).limit(allow * 2 + 2),
      db.select().from(leads).where(freshWhere([c.id], draft)).orderBy(desc(leads.leadScore)).limit(allow * 3 + 3),
    ]);
    lanes.push({
      c,
      draft,
      quota,
      allow,
      queue: [...followUps.map((lead) => ({ lead, follow: true })), ...fresh.map((lead) => ({ lead, follow: false }))],
    });
  }
  if (sendBlocked && blockedWithLeads) notes.push(`${sendBlocked} — leads are waiting`);

  if (!lanes.some((l) => l.queue.length)) {
    await setSendState(null, notes.length ? [...new Set(notes)].join(" · ") : null);
    return;
  }
  if (lanes.length > 1) {
    // rotate who goes first so an odd budget isn't always won by the same campaign
    const k = (g.__stockmixRotation = (g.__stockmixRotation ?? 0) + 1) % lanes.length;
    lanes.push(...lanes.splice(0, k));
  }

  let sent = 0;
  const canTake = (l: Lane) => l.queue.length > 0 && l.quota > 0 && l.allow > 0 && (l.draft || sent < sendRoom);
  const multi = lanes.length > 1;

  outer: while (lanes.some(canTake)) {
    for (const lane of lanes.filter(canTake)) {
      if (!(await stillEnabled())) break outer;
      if (!canTake(lane)) continue;
      const { lead, follow } = lane.queue.shift()!;
      if (inflight().has(lead.id)) continue;
      const tag = multi ? `“${lane.c.name}” · ` : "";
      await setSendState(`${tag}${lane.draft ? "drafting" : "writing & sending"} ${follow ? "follow-up " : ""}for ${lead.domain}`, notes.join(" · ") || null);
      try {
        inflight().add(lead.id);
        const step = (async () => {
          try {
            const { message } = await composeDraft(lead.id, { useAi: true, requireAi: ap.requireAi, reuse: true });
            if (!lane.draft) await sendMessage(message.id, { auto: true });
            return message;
          } finally {
            inflight().delete(lead.id);
          }
        })();
        const message = await withTimeout(step, STEP_TIMEOUT_MS, `Writing/sending for ${lead.domain}`);
        lane.allow--;
        if (lane.draft) {
          await logEvent(lead.campaignId, "draft", `Drafted ${message.step > 1 ? "follow-up" : "email"} for ${lead.name ?? lead.domain}`);
          await sleep(4000); // stay under free Gemini request limits
          continue;
        }
        sent++;
        lane.quota--;
        await logEvent(lead.campaignId, "send", `Sent ${message.step > 1 ? `follow-up #${message.step - 1}` : "email"} to ${lead.name ?? lead.domain} (${message.toEmail})`);
        await setSendState(`Sent to ${lead.domain}`, notes.join(" · ") || null, { lastSendAt: new Date().toISOString() });
        if (lanes.some(canTake)) {
          await setSendState(`Waiting ${ap.spacingSeconds}s before the next email`, notes.join(" · ") || null);
          const until = Date.now() + ap.spacingSeconds * 1000;
          while (Date.now() < until && (await stillEnabled())) await sleep(Math.min(2000, until - Date.now()));
        }
      } catch (e) {
        if (e instanceof AiUnavailableError) {
          // Gemini can't write right now — for ALL campaigns. Rest until it recovers instead of hammering it.
          const secs = Math.min(300, Math.max(45, Math.ceil(e.retryAfterSec ?? 90)));
          const note = `Gemini is rate-limited — emails resume automatically in ~${Math.ceil(secs / 60)} min (${e.message.slice(0, 120)})`;
          g.__stockmixBackoff = { until: Date.now() + secs * 1000, note };
          notes.push(note);
          break outer;
        }
        if (e instanceof SendConfigError || e instanceof DailyCapError) {
          // sending is broken for everyone, but drafting campaigns can carry on
          notes.push(e.message.slice(0, 160));
          if (e instanceof SendConfigError) g.__stockmixBackoff = { until: Date.now() + 120_000, note: e.message.slice(0, 160) };
          sent = Math.max(sent, sendRoom);
          continue;
        }
        // anything else is specific to this lead (no valid email, already contacted, one bad AI answer…) — skip it, keep going
        await logEvent(lead.campaignId, "warn", `Skipped ${lead.domain}: ${e instanceof Error ? e.message : "failed"}`.slice(0, 300));
      }
    }
  }
  const note = notes.length ? [...new Set(notes)].join(" · ") : null;
  await setSendState(g.__stockmixBackoff && g.__stockmixBackoff.until > Date.now() ? "Paused — waiting for Gemini / delivery to recover" : null, note);
}

/** Runs one outreach round unless one is already in progress. Never throws. */
export async function sendRound(): Promise<void> {
  if (sendLocked()) return;
  g.__stockmixSending = true;
  g.__stockmixSendingSince = Date.now();
  try {
    await outreachRound();
  } catch (e) {
    await setSendState(null, `Sender error: ${e instanceof Error ? e.message.slice(0, 160) : "unknown"} — retrying`).catch(() => {});
  } finally {
    g.__stockmixSending = false;
  }
}

/** One hunt, with a hard deadline so a hung site / search can never block the autopilot. */
async function huntWithDeadline(campaign: Campaign, limit: number) {
  const run = runHuntJob({ campaignId: campaign.id, mode: "discover", limit, auto: true });
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), HUNT_DEADLINE_MS)));
  try {
    const res = await Promise.race([run, late]);
    if (res) return res;
    await db
      .update(jobs)
      .set({ status: "stopping" })
      .where(and(eq(jobs.campaignId, campaign.id), eq(jobs.status, "running")));
    run.catch(() => {});
    await logEvent(campaign.id, "warn", "A hunt took too long and was stopped so the other work could continue");
    return { processed: 0, found: 0 };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** The hunt cycle: discover & qualify new leads for the active campaigns (emails are handled by the sender loop). */
export async function runCycle(): Promise<string> {
  if (huntLocked()) return "A cycle is already running";
  g.__stockmixRunning = true;
  g.__stockmixRunningSince = Date.now();
  const parts: string[] = [];
  let totalScanned = 0;
  let totalFound = 0;
  try {
    let ap = await getSetting("autopilot");
    const active = await activeCampaigns();
    if (!active.length) {
      parts.push("no active campaigns — activate one to start hunting");
      return parts.join(" · ");
    }
    void sendRound(); // existing leads don't wait for the hunt

    if (await stillEnabled()) {
      ap = await getSetting("autopilot");
      const [ready, busy] = await Promise.all([readyByCampaign(active.map((c) => c.id)), huntingCampaignIds()]);
      const paused = active.filter((c) => (ready.get(c.id) ?? 0) >= BACKLOG_PAUSE);
      const free = active.filter((c) => !paused.includes(c) && !busy.includes(c.id));
      for (const c of paused) parts.push(`“${c.name}”: ${ready.get(c.id)} leads waiting — discovery paused until its backlog shrinks`);
      if (free.length) {
        const k = ap.cycles % free.length;
        const picked = [...free.slice(k), ...free.slice(0, k)].slice(0, MAX_PARALLEL_HUNTS);
        const each = Math.max(3, Math.ceil(ap.scanPerCycle / picked.length));
        await setPhase(`Hunting ${picked.map((c) => `“${c.name}”`).join(", ")}`);
        const results = await Promise.all(
          picked.map(async (campaign) => {
            try {
              const res = await huntWithDeadline(campaign, each);
              if (res.processed) await logEvent(campaign.id, "hunt", `Autopilot scanned ${res.processed} sites — ${res.found} qualified leads`);
              return { campaign, ...res };
            } catch {
              return { campaign, processed: 0, found: 0 };
            }
          }),
        );
        for (const r of results) {
          totalScanned += r.processed;
          totalFound += r.found;
          parts.push(`scanned ${r.processed} for “${r.campaign.name}”, ${r.found} qualified`);
        }
        const waiting = free.length - picked.length;
        if (waiting > 0) parts.push(`${waiting} more campaign${waiting === 1 ? "" : "s"} next cycle`);
      } else if (busy.length) parts.push("hunts already running — skipped discovery");
    }
    void sendRound(); // fresh leads go out right away
  } catch (e) {
    parts.push(`error: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    const ap = await getSetting("autopilot").catch(() => null);
    const now = new Date();
    const result = `${now.toLocaleString("en-GB")} — ${parts.join(" · ") || "nothing to do"}`;
    if (ap) {
      await setSetting("autopilot", {
        phase: ap.enabled ? "Idle — waiting for next cycle" : null,
        lastCycleAt: now.toISOString(),
        nextCycleAt: ap.enabled ? new Date(now.getTime() + ap.cycleMinutes * 60_000).toISOString() : null,
        lastResult: result,
        cycles: ap.cycles + 1,
        totalScanned: ap.totalScanned + totalScanned,
        totalFound: ap.totalFound + totalFound,
      }).catch(() => {});
    }
    g.__stockmixRunning = false;
  }
  return parts.join(" · ") || "nothing to do";
}

/** "Run now": wakes both loops immediately and lifts any rest period. */
export async function runNow() {
  g.__stockmixBackoff = null;
  void sendRound();
  return runCycle();
}

async function tick() {
  try {
    const ap = await getSetting("autopilot");
    if (!ap.enabled) return;
    void sendRound(); // the sender never waits for the hunt
    if (huntLocked()) return;
    if (ap.nextCycleAt && new Date(ap.nextCycleAt).getTime() > Date.now()) return;
    await runCycle();
  } catch {
    /* the ticker must never crash the server */
  }
}

export async function startAutopilot() {
  if (g.__stockmixTicker) return;
  g.__stockmixTicker = setInterval(() => void tick(), TICK_MS);
  g.__stockmixTicker.unref?.();
  try {
    await recoverStaleJobs();
    const ap = await getSetting("autopilot");
    if (ap.enabled) await setSetting("autopilot", { phase: "Resuming after restart", sendPhase: null, nextCycleAt: null });
  } catch {
    /* DB may not be ready yet; the next tick will pick things up */
  }
  setTimeout(() => void tick(), 8000).unref?.();
}

export async function enableAutopilot(patch: Partial<AutopilotSettings>) {
  g.__stockmixBackoff = null;
  const next = await setSetting("autopilot", { ...patch, enabled: true, nextCycleAt: null, phase: "Starting…", sendNote: null });
  setTimeout(() => void tick(), 500).unref?.();
  return next;
}

export async function disableAutopilot() {
  g.__stockmixSendState = undefined;
  const next = await setSetting("autopilot", { enabled: false, nextCycleAt: null, phase: null, sendPhase: null, sendNote: null });
  // ask any autopilot-owned hunt that's in flight to stop
  await db
    .update(jobs)
    .set({ status: "stopping" })
    .where(and(eq(jobs.status, "running"), like(jobs.label, "Autopilot%")));
  return next;
}

export async function autopilotSnapshot() {
  const [ap, brevo, today, aiReady, all, hunting, todayBy, autoSent] = await Promise.all([
    getSetting("autopilot"),
    getSetting("brevo"),
    sentToday(),
    hasUsableKey(),
    db.select().from(campaigns).where(inArray(campaigns.status, ["active", "paused"])).orderBy(asc(campaigns.id)),
    huntingCampaignIds(),
    sentTodayByCampaign(),
    db.select({ n: sql<number>`count(*)::int` }).from(messages).where(and(eq(messages.status, "sent"), eq(messages.auto, true))),
  ]);
  const active = all.filter((c) => c.status === "active");
  const ready = await readyByCampaign(active.map((c) => c.id));
  return {
    // the sent counter comes straight from the messages table so the two loops never fight over it
    settings: { ...ap, totalSent: autoSent[0]?.n ?? 0 },
    running: isCycleRunning(),
    sending: isSending(),
    ready: [...ready.values()].reduce((a, b) => a + b, 0),
    sentToday: today,
    dailyCap: brevo.dailyCap,
    emailConfigured: !!(brevo.apiKey && brevo.senderEmail),
    aiReady,
    activeCampaigns: active.map((c) => ({ id: c.id, name: c.name })),
    campaigns: all.map((c) => ({
      id: c.id,
      name: c.name,
      status: c.status,
      ready: ready.get(c.id) ?? 0,
      sentToday: todayBy.get(c.id) ?? 0,
      dailyCap: c.dailyCap,
      reviewFirst: c.reviewFirst,
      hunting: hunting.includes(c.id),
    })),
  };
}
