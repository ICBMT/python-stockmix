import { and, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { db } from "@/db";
import { campaigns, events, jobs, leads, messages, suppression } from "@/db/schema";
import { campaignStats } from "@/lib/campaigns";
import { parseCampaignIds } from "@/lib/filters";
import { handle, ok } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Dashboard numbers. `?campaign=1,3` scopes every figure, chart and feed to those campaigns; omit it for the whole account. */
export const GET = handle(async (req: NextRequest) => {
  const ids = parseCampaignIds(req.nextUrl.searchParams.get("campaign"));
  const inLeads = ids.length ? inArray(leads.campaignId, ids) : undefined;
  const inMsgs = ids.length ? inArray(messages.campaignId, ids) : undefined;
  const inEvents = ids.length ? inArray(events.campaignId, ids) : undefined;
  const inJobs = ids.length ? inArray(jobs.campaignId, ids) : undefined;
  const w = (...c: (SQL | undefined)[]) => and(...c);

  const since = new Date(Date.now() - 13 * 86400_000);
  since.setHours(0, 0, 0, 0);

  const [[totals], [msg], [sup], sentByDay, foundByDay, pipeline, top, timeline, camps, stats, running] = await Promise.all([
    db
      .select({
        total: sql<number>`count(*)::int`,
        scanned: sql<number>`(count(*) filter (where ${leads.status} = 'scanned'))::int`,
        qualified: sql<number>`(count(*) filter (where ${leads.qualified}))::int`,
        withEmail: sql<number>`(count(*) filter (where jsonb_array_length(${leads.emails}) > 0))::int`,
        hot: sql<number>`(count(*) filter (where ${leads.qualified} and jsonb_array_length(${leads.emails}) > 0))::int`,
        avgFit: sql<number>`coalesce(round(avg(${leads.fit}) filter (where ${leads.status} = 'scanned'))::int, 0)`,
      })
      .from(leads)
      .where(inLeads),
    db
      .select({
        sent: sql<number>`(count(*) filter (where ${messages.status} = 'sent'))::int`,
        drafts: sql<number>`(count(*) filter (where ${messages.status} = 'draft'))::int`,
        failed: sql<number>`(count(*) filter (where ${messages.status} = 'failed'))::int`,
        followUps: sql<number>`(count(*) filter (where ${messages.status} = 'sent' and ${messages.step} > 1))::int`,
      })
      .from(messages)
      .where(inMsgs),
    db.select({ n: sql<number>`count(*)::int` }).from(suppression),
    db
      .select({ d: sql<string>`to_char(date_trunc('day', ${messages.sentAt}), 'YYYY-MM-DD')`, n: sql<number>`count(*)::int` })
      .from(messages)
      .where(w(sql`${messages.status} = 'sent' and ${messages.sentAt} >= ${since}`, inMsgs))
      .groupBy(sql`1`),
    db
      .select({ d: sql<string>`to_char(date_trunc('day', ${leads.createdAt}), 'YYYY-MM-DD')`, n: sql<number>`count(*)::int` })
      .from(leads)
      .where(w(sql`${leads.qualified} and ${leads.createdAt} >= ${since}`, inLeads))
      .groupBy(sql`1`),
    db.select({ stage: leads.pipeline, n: sql<number>`count(*)::int` }).from(leads).where(inLeads).groupBy(leads.pipeline),
    db
      .select({ lead: leads, campaignName: campaigns.name })
      .from(leads)
      .innerJoin(campaigns, eq(campaigns.id, leads.campaignId))
      .where(w(sql`${leads.qualified}`, inLeads))
      .orderBy(desc(leads.leadScore))
      .limit(6),
    db
      .select({ event: events, campaignName: campaigns.name })
      .from(events)
      .leftJoin(campaigns, eq(campaigns.id, events.campaignId))
      .where(inEvents)
      .orderBy(desc(events.createdAt))
      .limit(14),
    db
      .select({ id: campaigns.id, name: campaigns.name, status: campaigns.status, dailyCap: campaigns.dailyCap, reviewFirst: campaigns.reviewFirst })
      .from(campaigns)
      .orderBy(desc(campaigns.createdAt)),
    campaignStats(),
    db.select({ campaignId: jobs.campaignId }).from(jobs).where(w(sql`${jobs.status} in ('running','stopping')`, inJobs)),
  ]);

  const days: { d: string; sent: number; found: number }[] = [];
  for (let i = 13; i >= 0; i--) {
    const dt = new Date(Date.now() - i * 86400_000);
    const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
    days.push({ d: key, sent: sentByDay.find((x) => x.d === key)?.n ?? 0, found: foundByDay.find((x) => x.d === key)?.n ?? 0 });
  }

  return ok({
    scope: ids,
    totals,
    messages: msg,
    suppressed: sup.n,
    days,
    pipeline,
    top: top.map((t) => ({ ...t.lead, campaignName: t.campaignName })),
    events: timeline.map((t) => ({ ...t.event, campaignName: t.campaignName })),
    campaigns: camps.map((c) => ({ ...c, stats: stats.get(c.id) ?? null, hunting: running.some((r) => r.campaignId === c.id) })),
    runningJobs: running.length,
  });
});
