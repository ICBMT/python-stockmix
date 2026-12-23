import { and, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { db } from "@/db";
import { campaigns, leads, messages } from "@/db/schema";
import { parseCampaignIds } from "@/lib/filters";
import { handle, ok } from "@/lib/http";
import { sentToday } from "@/lib/outreach";
import { getSetting } from "@/lib/settings";

export const dynamic = "force-dynamic";

/**
 * Outreach list. Filters: `status` (draft|sent|failed|all), `campaign` (one id or a comma-separated list), `q` (domain, name, subject or recipient).
 * `counts` always covers EVERY campaign (ignoring the status/campaign filters) so the UI can show per-campaign badges.
 */
export const GET = handle(async (req: NextRequest) => {
  const sp = req.nextUrl.searchParams;
  const status = sp.get("status");
  const ids = parseCampaignIds(sp.get("campaign"));
  const q = sp.get("q")?.trim();

  const where = and(
    status && status !== "all" ? eq(messages.status, status) : undefined,
    ids.length ? inArray(messages.campaignId, ids) : undefined,
    q ? or(ilike(leads.domain, `%${q}%`), ilike(leads.name, `%${q}%`), ilike(messages.subject, `%${q}%`), ilike(messages.toEmail, `%${q}%`)) : undefined,
  );

  const start = new Date();
  start.setHours(0, 0, 0, 0);

  const [rows, counts, brevo, today, todayByCampaign] = await Promise.all([
    db
      .select({
        message: messages,
        lead: { id: leads.id, domain: leads.domain, name: leads.name, fit: leads.fit },
        campaign: { id: campaigns.id, name: campaigns.name },
      })
      .from(messages)
      .innerJoin(leads, eq(leads.id, messages.leadId))
      .innerJoin(campaigns, eq(campaigns.id, messages.campaignId))
      .where(where)
      .orderBy(desc(sql`coalesce(${messages.sentAt}, ${messages.createdAt})`), desc(messages.id))
      .limit(300),
    db
      .select({
        campaignId: messages.campaignId,
        draft: sql<number>`(count(*) filter (where ${messages.status} = 'draft'))::int`,
        sent: sql<number>`(count(*) filter (where ${messages.status} = 'sent'))::int`,
        failed: sql<number>`(count(*) filter (where ${messages.status} = 'failed'))::int`,
      })
      .from(messages)
      .groupBy(messages.campaignId),
    getSetting("brevo"),
    sentToday(),
    db
      .select({ campaignId: messages.campaignId, n: sql<number>`count(*)::int` })
      .from(messages)
      .where(and(eq(messages.status, "sent"), sql`${messages.sentAt} >= ${start}`))
      .groupBy(messages.campaignId),
  ]);

  const todayMap = new Map(todayByCampaign.map((r) => [r.campaignId, r.n]));
  const sentTodayFiltered = ids.length ? ids.reduce((a, id) => a + (todayMap.get(id) ?? 0), 0) : today;
  return ok({
    items: rows,
    counts: counts.map((c) => ({ ...c, sentToday: todayMap.get(c.campaignId) ?? 0 })),
    sentToday: today,
    sentTodayFiltered,
    dailyCap: brevo.dailyCap,
    configured: !!(brevo.apiKey && brevo.senderEmail),
  });
});
