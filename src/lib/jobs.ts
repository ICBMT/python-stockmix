import { and, eq, inArray, lt } from "drizzle-orm";
import { db } from "@/db";
import { campaigns, jobs, leads } from "@/db/schema";
import { logEvent, suggestDomains } from "./agent";
import { discoverDomains, filterUnknown, markSeen } from "./discovery";
import { normalizeDomain } from "./net";
import { scanLead, type ScanResult } from "./scanner";

type Campaign = typeof campaigns.$inferSelect;

/**
 * Several campaigns can hunt at the same time. This process-wide limiter keeps the total number of
 * simultaneous site scans bounded so many campaigns never overload the server or the AI / search quotas.
 */
const MAX_CONCURRENT_SCANS = 8;
const slots = globalThis as typeof globalThis & { __stockmixScanSlots?: { active: number; waiters: (() => void)[] } };
const pool = (slots.__stockmixScanSlots ??= { active: 0, waiters: [] });

async function withScanSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (pool.active >= MAX_CONCURRENT_SCANS) await new Promise<void>((resolve) => pool.waiters.push(resolve));
  else pool.active++;
  try {
    return await fn();
  } finally {
    const next = pool.waiters.shift();
    if (next) next(); // hand our slot straight to the next waiter
    else pool.active--;
  }
}

/** A hunt row that is still "running" long after it started belongs to a task that died — close it so it can't block its campaign forever. */
const STALE_JOB_MS = 45 * 60_000;
export async function reapStaleJobs() {
  await db
    .update(jobs)
    .set({ status: "stopped", finishedAt: new Date() })
    .where(and(inArray(jobs.status, ["running", "stopping"]), lt(jobs.createdAt, new Date(Date.now() - STALE_JOB_MS))));
}

/** Ids of campaigns that currently have a hunt in flight. */
export async function huntingCampaignIds(): Promise<number[]> {
  await reapStaleJobs();
  const rows = await db.select({ id: jobs.campaignId }).from(jobs).where(inArray(jobs.status, ["running", "stopping"]));
  return [...new Set(rows.map((r) => r.id).filter((x): x is number => x !== null))];
}

async function assertNotHunting(campaignId: number) {
  await reapStaleJobs();
  const [busy] = await db
    .select({ id: jobs.id })
    .from(jobs)
    .where(and(eq(jobs.campaignId, campaignId), inArray(jobs.status, ["running", "stopping"])))
    .limit(1);
  if (busy) throw new Error("This campaign already has a hunt running — wait for it to finish or stop it first.");
}

export type HuntParams = {
  campaignId: number;
  mode: "urls" | "discover";
  targets?: string[];
  limit?: number;
  /** Set by the autopilot so job history shows where it came from. */
  auto?: boolean;
};

export type HuntResult = { processed: number; found: number };

export async function saveScan(campaign: Campaign, domain: string, source: string, scan: ScanResult) {
  const values = {
    campaignId: campaign.id,
    domain,
    url: `https://${domain}`,
    name: scan.name,
    description: scan.description,
    category: scan.category,
    summary: scan.summary,
    source,
    status: scan.status,
    error: scan.error ?? null,
    fit: scan.fit,
    fitReason: scan.fitReason,
    hooks: scan.hooks,
    qualified: scan.qualified,
    leadScore: scan.leadScore,
    emails: scan.emails,
    phones: scan.phones,
    socials: scan.socials,
    signals: scan.signals,
    lastScannedAt: new Date(),
  };
  const { campaignId: _c, domain: _d, source: _s, ...update } = values;
  void _c;
  void _d;
  void _s;
  const [row] = await db
    .insert(leads)
    .values(values)
    .onConflictDoUpdate({ target: [leads.campaignId, leads.domain], set: update })
    .returning();
  return row;
}

async function stopRequested(jobId: number) {
  const [j] = await db.select({ status: jobs.status }).from(jobs).where(eq(jobs.id, jobId));
  return !j || j.status === "stopping" || j.status === "stopped";
}

function describe(c: Campaign, params: HuntParams) {
  const prefix = params.auto ? "Autopilot · " : "";
  return `${prefix}${c.name} · ${params.mode === "urls" ? `Scan ${params.targets?.length ?? 0} sites` : "Discovery"}`;
}

async function createJob(params: HuntParams) {
  const [c] = await db.select().from(campaigns).where(eq(campaigns.id, params.campaignId));
  if (!c) throw new Error("Campaign not found");
  await assertNotHunting(c.id);
  const [job] = await db
    .insert(jobs)
    .values({ campaignId: c.id, mode: params.mode, label: describe(c, params), params: params as unknown as Record<string, unknown> })
    .returning();
  return { job, campaign: c };
}

/** Starts a hunt in the background (used by the UI). */
export async function startHunt(params: HuntParams) {
  const { job, campaign } = await createJob(params);
  void runHunt(job.id, campaign, params).catch(() => {});
  return job;
}

/** Starts a hunt and waits for it to finish (used by the autopilot). */
export async function runHuntJob(params: HuntParams): Promise<HuntResult> {
  const { job, campaign } = await createJob(params);
  return runHunt(job.id, campaign, params);
}

/** Jobs left "running" by a previous process can never finish — close them out. */
export async function recoverStaleJobs() {
  await db.update(jobs).set({ status: "stopped", finishedAt: new Date() }).where(inArray(jobs.status, ["running", "stopping"]));
}

export async function runHunt(jobId: number, campaign: Campaign, params: HuntParams): Promise<HuntResult> {
  const log: string[] = [];
  let lastFlush = 0;
  const flush = async (patch: Partial<typeof jobs.$inferInsert> = {}, force = false) => {
    const now = Date.now();
    if (!force && now - lastFlush < 400) return;
    lastFlush = now;
    await db.update(jobs).set({ log: log.slice(-250), ...patch }).where(eq(jobs.id, jobId));
  };
  const push = (s: string) => {
    log.push(`${new Date().toLocaleTimeString("en-GB")}  ${s}`);
  };

  let processed = 0;
  let found = 0;
  try {
    const mode = params.mode;
    let targets: string[] = [];

    if (mode === "urls") {
      targets = (params.targets ?? []).map((t) => normalizeDomain(t)).filter((d): d is string => !!d);
      push(`Queued ${targets.length} pasted sites`);
    } else {
      const limit = Math.min(params.limit ?? 30, 100);
      push(`Searching the open web for “${campaign.name}” targets (free: Bing + DuckDuckGo)…`);
      await flush({}, true);
      const cursorKey = "q";
      const res = await discoverDomains({
        campaign,
        want: limit,
        cursor: campaign.cursor[cursorKey] ?? 0,
        maxQueries: Math.max(4, Math.ceil(limit / 6)),
        log: push,
        shouldStop: () => stopRequested(jobId),
      });
      targets = res.domains;
      await db
        .update(campaigns)
        .set({ cursor: { ...campaign.cursor, [cursorKey]: res.cursor }, lastHuntAt: new Date() })
        .where(eq(campaigns.id, campaign.id));
      push(`Web search: ${targets.length} new candidate${targets.length === 1 ? "" : "s"}`);

      if (targets.length < Math.ceil(limit / 2) && !(await stopRequested(jobId))) {
        push("Search engines gave few results — asking the AI for matching businesses and verifying each one");
        const known = (campaign.seedDomains ?? []).concat(campaign.strategy?.seedDomains ?? []);
        const ai = await suggestDomains(campaign, limit, targets);
        targets = [...targets, ...(await filterUnknown(campaign.id, [...known, ...ai]))];
      }
      push(`${targets.length} new candidates to check`);
      targets = targets.slice(0, limit);
    }

    targets = [...new Set(targets)];
    await flush({ total: targets.length }, true);

    const queue = [...targets];
    const source = mode === "discover" ? "discovery" : "manual";
    const worker = async () => {
      while (queue.length) {
        if (await stopRequested(jobId)) return;
        const domain = queue.shift();
        if (!domain) return;
        push(`Scanning ${domain}…`);
        await flush({ processed, found });
        try {
          const scan = await withScanSlot(() => scanLead(domain, campaign));
          const reject = mode === "discover" && (scan.status !== "scanned" || scan.fit < 25);
          if (reject) {
            // remember it so we never scan it again (but retry transient network errors later)
            if (scan.status !== "error") await markSeen(campaign.id, domain, scan.status === "scanned" ? "off-target" : scan.status);
            push(`✕ ${domain} — ${scan.status === "scanned" ? `off-target (${scan.fit})` : (scan.error ?? scan.status)}`);
          } else {
            await saveScan(campaign, domain, source, scan);
            if (scan.status === "scanned") {
              if (scan.qualified) found++;
              push(`${scan.qualified ? "✓ MATCH" : "• weak "} ${domain} — fit ${scan.fit}${scan.emails.length ? ` · ${scan.emails[0]}` : " · no email"}${scan.aiUsed ? "" : " · keyword-scored"}`);
            } else {
              push(`✕ ${domain} — ${scan.error ?? scan.status}`);
            }
          }
        } catch (e) {
          push(`✕ ${domain} — ${e instanceof Error ? e.message : "scan failed"}`);
        }
        processed++;
        await flush({ processed, found });
      }
    };
    await Promise.all([worker(), worker(), worker()]);

    const stopped = await stopRequested(jobId);
    push(stopped ? "Stopped by user" : `Finished — ${found} qualified leads found`);
    await flush({ status: stopped ? "stopped" : "done", finishedAt: new Date(), processed, found }, true);
    if (!params.auto) await logEvent(campaign.id, "hunt", `Hunt finished: scanned ${processed}, ${found} qualified`);
  } catch (e) {
    push(`Fatal: ${e instanceof Error ? e.message : String(e)}`);
    await flush({ status: "failed", finishedAt: new Date(), processed, found }, true);
  }
  return { processed, found };
}
