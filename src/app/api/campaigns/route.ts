import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { db } from "@/db";
import { campaigns } from "@/db/schema";
import { buildStrategy, logEvent } from "@/lib/agent";
import { campaignStats, cleanCampaign, emptyStats, type CampaignBody as Body } from "@/lib/campaigns";
import { fail, handle, ok } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export const GET = handle(async () => {
  const [rows, stats] = await Promise.all([db.select().from(campaigns).orderBy(desc(campaigns.createdAt)), campaignStats()]);
  return ok(rows.map((c) => ({ ...c, stats: stats.get(c.id) ?? emptyStats(c.id) })));
});

export const POST = handle(async (req: NextRequest) => {
  const b = (await req.json()) as Body;
  const c = cleanCampaign(b);
  if (c.target.length < 10) return fail("Describe who or what the agent should hunt for (at least a sentence).");
  if (c.offer.length < 10) return fail("Describe what you want to promote (at least a sentence).");
  const name = (b.name ?? "").trim().slice(0, 80) || c.target.replace(/\s+/g, " ").slice(0, 60);
  const { strategy, aiError } = await buildStrategy(c);
  const [row] = await db.insert(campaigns).values({ ...c, name, status: "draft", strategy }).returning();
  await logEvent(row.id, aiError ? "warn" : "info", aiError ? `Campaign created — playbook built without AI (${aiError.slice(0, 100)})` : `Campaign created — AI playbook ready (${strategy.searchQueries.length} queries)`);
  return ok({ campaign: row, aiError }, 201);
});

/** Bulk controls for running many campaigns: pause every active campaign, or resume every paused one. */
export const PATCH = handle(async (req: NextRequest) => {
  const b = (await req.json().catch(() => ({}))) as { action?: string; ids?: number[] };
  const ids = Array.isArray(b.ids) ? b.ids.filter((x) => Number.isInteger(x)) : null;
  const scope = ids ? inArray(campaigns.id, ids) : undefined;
  if (b.action === "pause-all") {
    const rows = await db.update(campaigns).set({ status: "paused" }).where(and(eq(campaigns.status, "active"), scope)).returning({ id: campaigns.id });
    await Promise.all(rows.map((r) => logEvent(r.id, "info", "Campaign paused")));
    return ok({ changed: rows.length });
  }
  if (b.action === "resume-all") {
    const rows = await db
      .update(campaigns)
      .set({ status: "active" })
      .where(and(eq(campaigns.status, "paused"), isNotNull(campaigns.strategy), scope))
      .returning({ id: campaigns.id });
    await Promise.all(rows.map((r) => logEvent(r.id, "info", "Campaign activated — the agent is on it")));
    return ok({ changed: rows.length });
  }
  return fail("Unknown action");
});
