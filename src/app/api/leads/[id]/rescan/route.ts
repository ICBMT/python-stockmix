import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { db } from "@/db";
import { campaigns, leads } from "@/db/schema";
import { fail, handle, ok, type Ctx } from "@/lib/http";
import { saveScan } from "@/lib/jobs";
import { scanLead } from "@/lib/scanner";

export const dynamic = "force-dynamic";
export const maxDuration = 90;

export const POST = handle(async (_req: NextRequest, { params }: Ctx) => {
  const id = Number((await params).id);
  const [s] = await db.select().from(leads).where(eq(leads.id, id));
  if (!s) return fail("Not found", 404);
  const [c] = await db.select().from(campaigns).where(eq(campaigns.id, s.campaignId));
  if (!c) return fail("Campaign not found", 404);
  const scan = await scanLead(s.domain, c);
  const row = await saveScan(c, s.domain, s.source, scan);
  return ok(row);
});
