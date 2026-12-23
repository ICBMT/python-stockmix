import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { campaigns, leads, messages, suppression } from "@/db/schema";
import { BrevoError, brevoSend } from "./brevo";
import { GeminiError, generateWithPool, parseJsonLoose } from "./gemini";
import { getSetting, type ProfileSettings } from "./settings";

type Lead = typeof leads.$inferSelect;
type Campaign = typeof campaigns.$inferSelect;
type Message = typeof messages.$inferSelect;

const PREFERRED = ["hello", "contact", "info", "shop", "support", "team", "sales", "owner", "hi", "care", "store", "orders"];
const EMAIL_OK = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** The AI couldn't write the email right now (no key, rate limited…). Not a lead problem — try again later. */
export class AiUnavailableError extends Error {
  constructor(
    message: string,
    /** Seconds until Gemini is expected to be usable again (when known). */
    public retryAfterSec?: number,
  ) {
    super(message);
  }
}
/** Problem that affects every send (bad Brevo key, unverified sender). Stop and tell the user. */
export class SendConfigError extends Error {}
export class DailyCapError extends Error {}

export function pickRecipient(emails: string[]): string | null {
  if (!emails.length) return null;
  const rank = (e: string) => {
    const i = PREFERRED.indexOf(e.split("@")[0]);
    return i === -1 ? 99 : i;
  };
  return [...emails].sort((a, b) => rank(a) - rank(b))[0];
}

async function usableEmails(emails: string[]): Promise<string[]> {
  const list = emails.map((e) => e.trim().toLowerCase()).filter((e) => EMAIL_OK.test(e));
  if (!list.length) return [];
  const [blocked, sent] = await Promise.all([
    db.select({ e: suppression.email }).from(suppression).where(inArray(suppression.email, list)),
    db.select({ e: messages.toEmail }).from(messages).where(and(inArray(messages.toEmail, list), eq(messages.status, "sent"))),
  ]);
  const bad = new Set([...blocked.map((x) => x.e), ...sent.map((x) => x.e)]);
  return list.filter((e) => !bad.has(e));
}

function greeting(lead: Lead) {
  const n = lead.name?.split(/[|\-–—:]/)[0].trim();
  return n && n.length <= 40 ? `Hi ${n} team,` : "Hi there,";
}

function templateDraft(lead: Lead, c: Campaign, step: number, prev: Message | null): { subject: string; body: string } {
  const stock = lead.signals.stock;
  const name = lead.name ?? lead.domain;
  if (step > 1 && prev) {
    return {
      subject: prev.subject.startsWith("Re:") ? prev.subject : `Re: ${prev.subject}`,
      body: [greeting(lead), "", `Just following up on my note last week about ${c.name.toLowerCase()}. If it's not a priority right now, no problem at all — happy to answer any questions if it is.`, c.ctaUrl ? `\n${c.ctaUrl}` : ""]
        .filter((l, i, a) => !(l === "" && a[i - 1] === ""))
        .join("\n"),
    };
  }
  const observation = stock?.isMixed
    ? `I was browsing ${lead.domain} and noticed ${stock.soldOut} of your ${stock.total} products are currently sold out while the rest of the catalog is still available.`
    : lead.hooks[0]
      ? `I came across ${lead.domain} and noticed ${lead.hooks[0].replace(/^[A-Z]/, (m) => m.toLowerCase())}.`
      : `I came across ${lead.domain} and thought this might be relevant to you.`;
  return {
    subject: stock?.isMixed ? `Sold-out items on ${name}`.slice(0, 80) : `Quick idea for ${name}`.slice(0, 80),
    body: [greeting(lead), "", observation, "", c.offer, c.ctaUrl ? `\nYou can take a look here: ${c.ctaUrl}` : "", "", "Happy to answer any questions — no pressure either way."]
      .filter((l, i, a) => !(l === "" && a[i - 1] === ""))
      .join("\n"),
  };
}

function buildPrompt(lead: Lead, c: Campaign, p: ProfileSettings, step: number, prev: Message | null) {
  const stock = lead.signals.stock;
  const strat = c.strategy;
  const facts = [
    `Business: ${lead.name ?? lead.domain} (${lead.domain})`,
    lead.summary && `What they do: ${lead.summary}`,
    lead.description && `Their own description: ${lead.description}`,
    lead.category && `Category: ${lead.category}`,
    lead.hooks.length && `Specific details you may mention: ${lead.hooks.join(" | ")}`,
    lead.fitReason && `Why they fit: ${lead.fitReason}`,
    stock?.isShopify && `Catalog observation: ${stock.soldOut} of ${stock.total} products are sold out (${stock.soldOutPct}%) while ${stock.available} are available. Sold-out examples: ${stock.samples.filter((s) => !s.available).slice(0, 3).map((s) => s.title).join("; ") || "n/a"}`,
  ]
    .filter(Boolean)
    .map((x) => `- ${x}`)
    .join("\n");
  const followUp = step > 1 && prev;
  return `You write short, genuinely personal outbound marketing emails for an autonomous marketing agent.

CAMPAIGN
- What we are promoting: ${c.offer}
- Link: ${c.ctaUrl || "n/a"}
- How the user wants it marketed: ${c.approach || "n/a"}
${strat?.emailAngle ? `- Recommended angle: ${strat.emailAngle}\n` : ""}${followUp && strat?.followUpAngle ? `- Follow-up angle: ${strat.followUpAngle}\n` : ""}- Tone: ${c.tone}

RECIPIENT
${facts}

SENDER
- Name: ${p.yourName || "the sender"}${p.company ? ` from ${p.company}` : ""}

${followUp ? `THIS IS FOLLOW-UP #${step - 1}. The previous email (no reply yet) was:\nSubject: ${prev.subject}\n${prev.body.slice(0, 900)}\n\nWrite a brief, friendly nudge that adds one NEW useful point instead of repeating. 40-70 words. Keep the subject as a "Re:" reply to the original.\n` : "THIS IS THE FIRST EMAIL. 70–110 words."}
RULES
- Plain text only. Write as one person to one person.
- Open with one concrete, TRUE detail about THIS business taken only from the facts above. Never invent facts, reviews, traffic, revenue or relationships.
- Explain in one sentence how the offer helps THEM. Exactly one soft call to action; include the link once if provided.
- No placeholders like [Name]; greet naturally (e.g. "${greeting(lead)}"). No emojis, no hype, no fake familiarity.
- Do NOT write a signature or an unsubscribe line — they are appended automatically.
- Subject: under 55 characters, specific, no clickbait, no ALL CAPS.${strat?.subjectIdeas?.length && !followUp ? `\n- Subject style inspiration: ${strat.subjectIdeas.join(" / ")}` : ""}

Return ONLY JSON: {"subject": string, "body": string}`;
}

export async function composeDraft(leadId: number, opts: { useAi?: boolean; requireAi?: boolean; reuse?: boolean } = {}) {
  const [lead] = await db.select().from(leads).where(eq(leads.id, leadId));
  if (!lead) throw new Error("Lead not found");
  const [campaign] = await db.select().from(campaigns).where(eq(campaigns.id, lead.campaignId));
  if (!campaign) throw new Error("Campaign not found");

  if (opts.reuse) {
    const [existing] = await db
      .select()
      .from(messages)
      .where(and(eq(messages.leadId, leadId), eq(messages.status, "draft")))
      .limit(1);
    if (existing) return { message: existing, aiError: null as string | null };
  }

  const history = await db.select().from(messages).where(and(eq(messages.leadId, leadId), eq(messages.status, "sent"))).orderBy(messages.sentAt);
  const prev = history.length ? history[history.length - 1] : null;
  const step = history.length + 1;

  let to: string | null;
  if (prev) {
    const [blocked] = await db.select().from(suppression).where(eq(suppression.email, prev.toEmail));
    to = blocked ? null : prev.toEmail;
    if (!to) throw new Error("This recipient is on your do-not-contact list");
  } else {
    const candidates = await usableEmails(lead.emails);
    to = pickRecipient(candidates);
    if (!to) throw new Error(lead.emails.length ? "Every email found for this lead was already contacted or blocked" : "No public email found for this lead");
  }
  const profile = await getSetting("profile");

  let draft = templateDraft(lead, campaign, step, prev);
  let author = "template";
  let aiError: string | null = null;
  if (opts.useAi !== false) {
    let unavailable = false;
    let retryAfter: number | undefined;
    for (let attempt = 1; attempt <= 2; attempt++) {
      aiError = null;
      try {
        const { text, model } = await generateWithPool(buildPrompt(lead, campaign, profile, step, prev), profile.model, true, "high");
        const parsed = parseJsonLoose<{ subject?: string; body?: string }>(text);
        if (parsed.subject?.trim() && parsed.body?.trim()) {
          draft = { subject: parsed.subject.trim().slice(0, 140), body: parsed.body.trim() };
          author = model;
          break;
        }
        aiError = "Gemini returned an empty draft";
      } catch (e) {
        aiError = e instanceof Error ? e.message : "AI failed";
        // quota / auth / network trouble affects EVERY lead; anything else (bad JSON, blocked prompt) is about this lead only
        if (e instanceof GeminiError && e.kind !== "other") {
          unavailable = true;
          retryAfter = e.retryAfterSec;
          break;
        }
      }
    }
    if (aiError && opts.requireAi) {
      if (unavailable) throw new AiUnavailableError(aiError, retryAfter);
      // Lead-specific failure: park it (counts towards its 2 attempts) so one odd lead can never block the queue.
      await db.insert(messages).values({
        leadId,
        campaignId: campaign.id,
        step,
        toEmail: to,
        subject: draft.subject,
        body: draft.body,
        author: "template",
        status: "failed",
        error: `Gemini couldn't write this email: ${aiError.slice(0, 200)}`,
      });
      throw new Error(`Gemini couldn't write an email for ${lead.domain}: ${aiError}`);
    }
  }
  const [row] = await db
    .insert(messages)
    .values({ leadId, campaignId: campaign.id, step, toEmail: to, subject: draft.subject, body: draft.body, author })
    .returning();
  return { message: row, aiError };
}

export function finalBody(body: string, p: ProfileSettings) {
  const sig = [p.yourName, p.company].filter(Boolean).join(" · ");
  const parts = [body.trim()];
  if (p.signature || sig) parts.push(`${p.signature || `— ${sig}`}`);
  if (p.optOutLine) parts.push(`—\n${p.optOutLine}`);
  return parts.join("\n\n");
}

export async function sentToday(): Promise<number> {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(messages)
    .where(and(eq(messages.status, "sent"), gte(messages.sentAt, start)));
  return r?.n ?? 0;
}

export async function sendMessage(id: number, opts: { auto?: boolean } = {}) {
  const [m] = await db.select().from(messages).where(eq(messages.id, id));
  if (!m) throw new Error("Message not found");
  if (m.status === "sent") throw new Error("Already sent");
  const to = m.toEmail.trim().toLowerCase();
  const fail = async (reason: string): Promise<never> => {
    await db.update(messages).set({ status: "failed", error: reason }).where(eq(messages.id, id));
    throw new Error(reason);
  };
  if (!EMAIL_OK.test(to)) return fail("Invalid recipient address");
  const [blocked] = await db.select().from(suppression).where(eq(suppression.email, to));
  if (blocked) return fail("Recipient is on your do-not-contact list");
  if (m.step <= 1) {
    const [dupe] = await db
      .select({ id: messages.id })
      .from(messages)
      .where(and(eq(messages.toEmail, to), eq(messages.status, "sent")))
      .limit(1);
    if (dupe) return fail("You've already emailed this address");
  } else {
    const [dupe] = await db
      .select({ id: messages.id })
      .from(messages)
      .where(and(eq(messages.leadId, m.leadId), eq(messages.step, m.step), eq(messages.status, "sent")))
      .limit(1);
    if (dupe) return fail("This follow-up was already sent");
  }
  const [lead] = await db.select({ pipeline: leads.pipeline }).from(leads).where(eq(leads.id, m.leadId));
  if (lead && (lead.pipeline === "replied" || lead.pipeline === "won" || lead.pipeline === "archived") && m.step > 1) {
    return fail(`Lead is marked “${lead.pipeline}” — no follow-up needed`);
  }
  const brevo = await getSetting("brevo");
  if (!brevo.apiKey || !brevo.senderEmail) {
    throw new SendConfigError("Email delivery isn't configured — add your Brevo key and sender in Settings → Email delivery.");
  }
  if ((await sentToday()) >= brevo.dailyCap) {
    throw new DailyCapError(`Daily send cap reached (${brevo.dailyCap}). Raise it in Settings → Email delivery.`);
  }
  const profile = await getSetting("profile");
  try {
    const providerId = await brevoSend({ to, subject: m.subject, text: finalBody(m.body, profile) });
    await db
      .update(messages)
      .set({ status: "sent", sentAt: new Date(), providerMessageId: providerId, error: null, auto: !!opts.auto })
      .where(eq(messages.id, id));
    await db
      .update(leads)
      .set({ pipeline: sql`case when ${leads.pipeline} in ('new','shortlisted') then 'contacted' else ${leads.pipeline} end` })
      .where(eq(leads.id, m.leadId));
    return providerId;
  } catch (e) {
    if (e instanceof BrevoError && e.fatal) {
      // Our configuration is at fault, not this recipient: keep the draft so it can be re-sent after fixing.
      await db.update(messages).set({ error: e.message }).where(eq(messages.id, id));
      throw new SendConfigError(e.message);
    }
    return fail(e instanceof Error ? e.message : "Send failed");
  }
}
