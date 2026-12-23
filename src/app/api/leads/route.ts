import { asc, desc, eq, sql } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { db } from "@/db";
import { campaigns, leads } from "@/db/schema";
import { buildLeadFilters } from "@/lib/filters";
import { handle, ok } from "@/lib/http";

export const dynamic = "force-dynamic";

export const GET = handle(async (req: NextRequest) => {
  const sp = req.nextUrl.searchParams;
  const page = Math.max(1, Number(sp.get("page") ?? 1));
  const pageSize = Math.min(100, Math.max(5, Number(sp.get("pageSize") ?? 20)));
  const where = buildLeadFilters(sp);
  const sort = sp.get("sort") ?? "score";
  const order = sort === "recent" ? desc(leads.createdAt) : sort === "fit" ? desc(leads.fit) : sort === "name" ? asc(leads.domain) : desc(leads.leadScore);

  const [items, [count]] = await Promise.all([
    db
      .select({ lead: leads, campaignName: campaigns.name })
      .from(leads)
      .innerJoin(campaigns, eq(campaigns.id, leads.campaignId))
      .where(where)
      .orderBy(order, desc(leads.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ n: sql<number>`count(*)::int` }).from(leads).where(where),
  ]);
  return ok({ items: items.map((r) => ({ ...r.lead, campaignName: r.campaignName })), total: count.n, page, pages: Math.max(1, Math.ceil(count.n / pageSize)) });
});
