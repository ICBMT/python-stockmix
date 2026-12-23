import { desc, eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { db } from "@/db";
import { campaigns, events, jobs, leads, type Strategy } from "@/db/schema";
import { logEvent } from "@/lib/agent";
import { campaignStats, cleanCampaign, emptyStats } from "@/lib/campaigns";
import { fail, handle, ok, type Ctx } from "@/lib/http";

export const dynamic = "force-dynamic";

export const GET = handle(async (_req: NextRequest, { params }: Ctx) => {
  const id = Number((await params).id);
  const [campaign] = await db.select().from(campaigns).where(eq(campaigns.id, id));
  if (!campaign) return fail("Campaign not found", 404);
  const [stats, timeline, recentJobs, top] = await Promise.all([
    campaignStats(id),
    db.select().from(events).where(eq(events.campaignId, id)).orderBy(desc(events.createdAt)).limit(25),
    db.select().from(jobs).where(eq(jobs.campaignId, id)).orderBy(desc(jobs.createdAt)).limit(6),
    db.select().from(leads).where(eq(leads.campaignId, id)).orderBy(desc(leads.leadScore)).limit(8),
  ]);
  return ok({ campaign, stats: stats.get(id) ?? emptyStats(id), events: timeline, jobs: recentJobs, topLeads: top });
});

const list = (v: unknown, max: number, len = 160) =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string").map((x) => x.trim().slice(0, len)).filter(Boolean))].slice(0, max) : undefined;

export const PATCH = handle(async (req: NextRequest, { params }: Ctx) => {
  const id = Number((await params).id);
  const [cur] = await db.select().from(campaigns).where(eq(campaigns.id, id));
  if (!cur) return fail("Campaign not found", 404);
  const b = (await req.json()) as Record<string, unknown> & { strategy?: Partial<Strategy> };
  const patch: Partial<typeof campaigns.$inferInsert> = {};

  if (typeof b.name === "string" && b.name.trim()) patch.name = b.name.trim().slice(0, 80);
  if (b.status === "active" || b.status === "paused" || b.status === "draft") {
    if (b.status === "active" && !cur.strategy) return fail("Generate the playbook first.");
    patch.status = b.status;
  }
  const brief = ["target", "offer", "approach", "ctaUrl", "tone", "regions", "analyzers", "seedDomains", "minFit", "followUpDays", "maxFollowUps", "dailyCap", "reviewFirst"].some((k) => k in b);
  if (brief) {
    const c = cleanCampaign({ ...cur, seedDomains: ("seedDomains" in b ? (b.seedDomains as string) : cur.seedDomains.join(" ")), ...(b as object) } as never);
    if (c.target.length < 10 || c.offer.length < 10) return fail("Target and offer need at least a sentence each.");
    Object.assign(patch, c);
  }
  if (b.strategy && cur.strategy) {
    const s = b.strategy;
    patch.strategy = {
      ...cur.strategy,
      searchQueries: list(s.searchQueries, 30, 120) ?? cur.strategy.searchQueries,
      keywords: list(s.keywords, 40, 60)?.map((k) => k.toLowerCase()) ?? cur.strategy.keywords,
      redFlags: list(s.redFlags, 20, 60) ?? cur.strategy.redFlags,
      subjectIdeas: list(s.subjectIdeas, 8, 80) ?? cur.strategy.subjectIdeas,
      emailAngle: typeof s.emailAngle === "string" ? s.emailAngle.slice(0, 800) : cur.strategy.emailAngle,
      followUpAngle: typeof s.followUpAngle === "string" ? s.followUpAngle.slice(0, 500) : cur.strategy.followUpAngle,
      idealCustomer: typeof s.idealCustomer === "string" ? s.idealCustomer.slice(0, 600) : cur.strategy.idealCustomer,
    };
    patch.cursor = {};
  }
  if (!Object.keys(patch).length) return fail("Nothing to update");
  const [row] = await db.update(campaigns).set(patch).where(eq(campaigns.id, id)).returning();
  if (patch.status && patch.status !== cur.status) {
    await logEvent(id, "info", patch.status === "active" ? "Campaign activated — the agent is on it" : `Campaign ${patch.status}`);
  }
  return ok(row);
});

export const DELETE = handle(async (_req: NextRequest, { params }: Ctx) => {
  await db.delete(campaigns).where(eq(campaigns.id, Number((await params).id)));
  return ok({ ok: true });
});
