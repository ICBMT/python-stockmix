import { desc } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { db } from "@/db";
import { leads } from "@/db/schema";
import { buildLeadFilters } from "@/lib/filters";
import { handle } from "@/lib/http";

export const dynamic = "force-dynamic";

function csvCell(v: unknown) {
  const s = Array.isArray(v) ? v.join("; ") : String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const GET = handle(async (req: NextRequest) => {
  const sp = req.nextUrl.searchParams;
  const rows = await db.select().from(leads).where(buildLeadFilters(sp)).orderBy(desc(leads.leadScore));
  const format = sp.get("format") === "json" ? "json" : "csv";
  const stamp = new Date().toISOString().slice(0, 10);
  if (format === "json") {
    return new Response(JSON.stringify(rows, null, 2), {
      headers: { "content-type": "application/json", "content-disposition": `attachment; filename="stockmix-leads-${stamp}.json"` },
    });
  }
  const cols = ["domain", "name", "category", "campaignId", "status", "pipeline", "qualified", "fit", "leadScore", "fitReason", "summary", "emails", "phones", "url", "lastScannedAt"] as const;
  const csv = [cols.join(","), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(","))].join("\n");
  return new Response(csv, {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="stockmix-leads-${stamp}.csv"` },
  });
});
