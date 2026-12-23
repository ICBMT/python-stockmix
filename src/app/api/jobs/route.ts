import { and, desc, eq, inArray } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { db } from "@/db";
import { campaigns, jobs } from "@/db/schema";
import { handle, ok } from "@/lib/http";

export const dynamic = "force-dynamic";

export const GET = handle(async (req: NextRequest) => {
  const sp = req.nextUrl.searchParams;
  const c = Number(sp.get("campaign"));
  const activeOnly = sp.get("active") === "1";
  const rows = await db
    .select({ job: jobs, campaignName: campaigns.name })
    .from(jobs)
    .leftJoin(campaigns, eq(campaigns.id, jobs.campaignId))
    .where(
      and(
        Number.isInteger(c) && c > 0 ? eq(jobs.campaignId, c) : undefined,
        activeOnly ? inArray(jobs.status, ["running", "stopping"]) : undefined,
      ),
    )
    .orderBy(desc(jobs.createdAt))
    .limit(activeOnly ? 30 : 12);
  return ok(rows.map((r) => ({ ...r.job, campaignName: r.campaignName })));
});
