import { eq } from "drizzle-orm";
import { db } from "@/db";
import { campaigns, events, type Strategy } from "@/db/schema";
import { generateWithPool, parseJsonLoose } from "./gemini";
import { normalizeDomain } from "./net";
import { getSetting } from "./settings";
import { keywordsFrom } from "./text";

type Campaign = typeof campaigns.$inferSelect;

export async function logEvent(campaignId: number | null, kind: "info" | "hunt" | "send" | "draft" | "warn", text: string) {
  try {
    await db.insert(events).values({ campaignId, kind, text: text.slice(0, 400) });
  } catch {
    /* logging must never break the agent */
  }
}

const clean = (v: unknown, max = 160): string[] =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string").map((x) => x.trim().slice(0, max)).filter(Boolean))] : [];

/** Offline fallback so the agent still works without any AI key. */
function fallbackStrategy(c: Pick<Campaign, "target" | "offer" | "regions" | "approach">): Strategy {
  const base = c.target.replace(/\s+/g, " ").trim().slice(0, 90);
  const words = keywordsFrom(c.target);
  const queries = [base, `${base} contact us`, `${base} about us`, `best ${base}`, `${base} small business`, `independent ${base}`];
  return {
    summary: "Basic playbook built without AI — add a Gemini key and regenerate for a sharper strategy.",
    idealCustomer: c.target.slice(0, 300),
    searchQueries: queries,
    keywords: words,
    redFlags: ["marketplace", "directory", "news", "blog"],
    emailAngle: c.approach || "Open with something specific about their business, explain the value in one sentence, ask a single low-pressure question.",
    subjectIdeas: ["Quick question about {business}", "Idea for {business}"],
    followUpAngle: "Short, friendly nudge that adds one new useful detail instead of repeating the first email.",
    seedDomains: [],
    generatedBy: "template",
    generatedAt: new Date().toISOString(),
  };
}

export async function buildStrategy(c: Pick<Campaign, "target" | "offer" | "approach" | "regions" | "tone" | "analyzers">): Promise<{ strategy: Strategy; aiError: string | null }> {
  const profile = await getSetting("profile");
  const prompt = `You are the strategist of an autonomous outbound-marketing agent. Turn the brief below into an executable playbook.

BRIEF
- Who/what to target: ${c.target}
- What we promote: ${c.offer}
- How to market it (user's guidance): ${c.approach || "not specified — choose a sensible angle"}
- Preferred regions: ${c.regions || "any"}
- Tone: ${c.tone}
${c.analyzers.includes("shopify_stock") ? "- Special signal: we only want Shopify stores that have both sold-out and available products (mixed stock).\n" : ""}
Produce:
- summary: 1-2 sentences describing the plan.
- idealCustomer: a precise 1-2 sentence profile of the ideal lead.
- searchQueries: 12 diverse web-search queries a human would type to find such businesses' own websites (NOT directories). Vary niche wording, product types, and intent. No site: operators, no quotes needed.
- keywords: 10-20 lowercase words/phrases that appear on websites that match.
- redFlags: 5-10 words/phrases that indicate a bad match (marketplaces, directories, news, competitors, enterprises).
- emailAngle: 2-3 sentences describing the best angle for a cold email to this audience, based on the user's guidance.
- subjectIdeas: 4 short, specific, non-clickbait subject line patterns (under 55 chars).
- followUpAngle: 1-2 sentences on how a follow-up email should differ from the first.
- seedDomains: up to 10 real, well-known domains (bare, e.g. "example.com") of businesses that match the target. Only include ones you are confident exist.

Return ONLY JSON with exactly those keys.`;
  try {
    const { text, model } = await generateWithPool(prompt, profile.model, true);
    const p = parseJsonLoose<Partial<Strategy>>(text);
    const queries = clean(p.searchQueries, 120);
    if (queries.length < 3) throw new Error("Gemini returned too few search queries");
    return {
      aiError: null,
      strategy: {
        summary: String(p.summary ?? "").slice(0, 400),
        idealCustomer: String(p.idealCustomer ?? c.target).slice(0, 500),
        searchQueries: queries.slice(0, 24),
        keywords: clean(p.keywords, 60).map((k) => k.toLowerCase()).slice(0, 30),
        redFlags: clean(p.redFlags, 60).slice(0, 14),
        emailAngle: String(p.emailAngle ?? c.approach).slice(0, 700),
        subjectIdeas: clean(p.subjectIdeas, 80).slice(0, 6),
        followUpAngle: String(p.followUpAngle ?? "").slice(0, 400),
        seedDomains: clean(p.seedDomains, 80)
          .map((d) => normalizeDomain(d))
          .filter((d): d is string => !!d)
          .slice(0, 12),
        generatedBy: model,
        generatedAt: new Date().toISOString(),
      },
    };
  } catch (e) {
    return { strategy: fallbackStrategy(c), aiError: e instanceof Error ? e.message : "AI unavailable" };
  }
}

export async function regenerateStrategy(campaignId: number) {
  const [c] = await db.select().from(campaigns).where(eq(campaigns.id, campaignId));
  if (!c) throw new Error("Campaign not found");
  const { strategy, aiError } = await buildStrategy(c);
  const [row] = await db.update(campaigns).set({ strategy }).where(eq(campaigns.id, campaignId)).returning();
  await logEvent(campaignId, aiError ? "warn" : "info", aiError ? `Playbook built without AI (${aiError.slice(0, 120)})` : `AI playbook ready — ${strategy.searchQueries.length} search queries`);
  return { campaign: row, aiError };
}

/** Last-resort discovery: ask the model for real businesses that match, then let the scanner verify them. */
export async function suggestDomains(c: Campaign, count: number, exclude: string[]): Promise<string[]> {
  const profile = await getSetting("profile");
  const prompt = `List up to ${count} REAL independent business websites that match this target. Only include domains you are confident exist and that run their own website (no marketplaces, directories or social profiles).

TARGET: ${c.target}
REGIONS: ${c.regions || "any"}
KEYWORDS: ${(c.strategy?.keywords ?? []).join(", ") || "n/a"}
ALREADY KNOWN (do not repeat): ${exclude.slice(0, 60).join(", ") || "none"}

Return ONLY JSON: {"domains": ["example.com", ...]}`;
  try {
    const { text } = await generateWithPool(prompt, profile.model, true, "low");
    const p = parseJsonLoose<{ domains?: unknown }>(text);
    return clean(p.domains, 80)
      .map((d) => normalizeDomain(d))
      .filter((d): d is string => !!d && !exclude.includes(d));
  } catch {
    return [];
  }
}
