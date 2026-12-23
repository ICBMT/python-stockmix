import { and, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { leads } from "@/db/schema";

/** Parses "3" or "1,4,7" into a clean list of campaign ids (empty = all campaigns). */
export function parseCampaignIds(raw: string | null | undefined): number[] {
  if (!raw) return [];
  return [...new Set(raw.split(",").map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 100);
}

export function buildLeadFilters(sp: URLSearchParams): SQL | undefined {
  const conds: SQL[] = [];
  const q = sp.get("q")?.trim();
  if (q) conds.push(or(ilike(leads.domain, `%${q}%`), ilike(leads.name, `%${q}%`), ilike(leads.description, `%${q}%`), ilike(leads.category, `%${q}%`))!);
  const filter = sp.get("filter") ?? "all";
  if (filter === "qualified") conds.push(eq(leads.qualified, true));
  if (filter === "hot") conds.push(and(eq(leads.qualified, true), sql`jsonb_array_length(${leads.emails}) > 0`)!);
  if (filter === "email") conds.push(sql`jsonb_array_length(${leads.emails}) > 0`);
  if (filter === "failed") conds.push(sql`${leads.status} <> 'scanned'`);
  const pipeline = sp.get("pipeline");
  if (pipeline && pipeline !== "all") conds.push(eq(leads.pipeline, pipeline));
  const ids = parseCampaignIds(sp.get("campaign"));
  if (ids.length) conds.push(inArray(leads.campaignId, ids));
  return conds.length ? and(...conds) : undefined;
}
