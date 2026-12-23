import { sql } from "drizzle-orm";
import { db } from "@/db";
import { normalizeDomain } from "./net";

export type CampaignStats = {
  campaignId: number;
  leads: number;
  scanned: number;
  qualified: number;
  withEmail: number;
  ready: number;
  contacted: number;
  replied: number;
  won: number;
  sent: number;
  drafts: number;
  followUps: number;
  /** Emails sent today (server-local day) from this campaign. */
  sentToday: number;
};

export const emptyStats = (campaignId: number): CampaignStats => ({
  campaignId,
  leads: 0,
  scanned: 0,
  qualified: 0,
  withEmail: 0,
  ready: 0,
  contacted: 0,
  replied: 0,
  won: 0,
  sent: 0,
  drafts: 0,
  followUps: 0,
  sentToday: 0,
});

/** One round-trip funnel numbers for every campaign (or just one). */
export async function campaignStats(onlyId?: number): Promise<Map<number, CampaignStats>> {
  const filter = onlyId ? sql`where campaign_id = ${onlyId}` : sql``;
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const [l, m] = await Promise.all([
    db.execute(sql`
      select campaign_id as "campaignId",
        count(*)::int as leads,
        (count(*) filter (where status = 'scanned'))::int as scanned,
        (count(*) filter (where qualified))::int as qualified,
        (count(*) filter (where jsonb_array_length(emails) > 0))::int as "withEmail",
        (count(*) filter (where qualified and jsonb_array_length(emails) > 0 and pipeline in ('new','shortlisted')
           and not exists (select 1 from messages m where m.lead_id = leads.id and m.status = 'sent')
           and not exists (select 1 from leads l2 join messages m2 on m2.lead_id = l2.id
                           where l2.domain = leads.domain and l2.id <> leads.id and m2.status = 'sent')))::int as ready,
        (count(*) filter (where pipeline = 'contacted'))::int as contacted,
        (count(*) filter (where pipeline = 'replied'))::int as replied,
        (count(*) filter (where pipeline = 'won'))::int as won
      from leads ${filter} group by campaign_id`),
    db.execute(sql`
      select campaign_id as "campaignId",
        (count(*) filter (where status = 'sent'))::int as sent,
        (count(*) filter (where status = 'draft'))::int as drafts,
        (count(*) filter (where status = 'sent' and step > 1))::int as "followUps",
        (count(*) filter (where status = 'sent' and sent_at >= ${startOfDay}))::int as "sentToday"
      from messages ${filter} group by campaign_id`),
  ]);
  const out = new Map<number, CampaignStats>();
  for (const r of l.rows as unknown as CampaignStats[]) out.set(r.campaignId, { ...emptyStats(r.campaignId), ...r });
  for (const r of m.rows as unknown as Pick<CampaignStats, "campaignId" | "sent" | "drafts" | "followUps" | "sentToday">[]) {
    out.set(r.campaignId, { ...(out.get(r.campaignId) ?? emptyStats(r.campaignId)), sent: r.sent, drafts: r.drafts, followUps: r.followUps, sentToday: r.sentToday });
  }
  return out;
}

export type CampaignBody = {
  name?: string;
  target?: string;
  offer?: string;
  approach?: string;
  ctaUrl?: string;
  tone?: string;
  regions?: string;
  analyzers?: string[];
  seedDomains?: string;
  minFit?: number;
  followUpDays?: number;
  maxFollowUps?: number;
  dailyCap?: number;
  reviewFirst?: boolean;
};

const ANALYZERS = ["shopify_stock"];
const int = (v: unknown, min: number, max: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : d);

export function cleanCampaign(b: CampaignBody) {
  const seeds = (b.seedDomains ?? "")
    .split(/[\s,;]+/)
    .map((d) => normalizeDomain(d))
    .filter((d): d is string => !!d)
    .slice(0, 50);
  return {
    target: (b.target ?? "").trim().slice(0, 1200),
    offer: (b.offer ?? "").trim().slice(0, 1500),
    approach: (b.approach ?? "").trim().slice(0, 1200),
    ctaUrl: (b.ctaUrl ?? "").trim().slice(0, 300),
    tone: (b.tone ?? "").trim().slice(0, 200) || "warm, concise, human — no hype, no buzzwords",
    regions: (b.regions ?? "").trim().slice(0, 200),
    analyzers: (b.analyzers ?? []).filter((a) => ANALYZERS.includes(a)),
    seedDomains: [...new Set(seeds)],
    minFit: int(b.minFit, 10, 95, 60),
    followUpDays: int(b.followUpDays, 0, 30, 4),
    maxFollowUps: int(b.maxFollowUps, 0, 3, 1),
    dailyCap: int(b.dailyCap, 0, 500, 0),
    reviewFirst: b.reviewFirst === true,
  };
}

