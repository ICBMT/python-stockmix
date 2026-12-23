import type { apiKeys, campaigns, jobs, leads, messages, suppression } from "@/db/schema";

type Dated<T> = {
  [K in keyof T]: T[K] extends Date ? string : T[K] extends Date | null ? string | null : T[K];
};

export type Lead = Dated<typeof leads.$inferSelect> & { campaignName?: string };
export type Campaign = Dated<typeof campaigns.$inferSelect>;
export type Message = Dated<typeof messages.$inferSelect>;
export type Job = Dated<typeof jobs.$inferSelect>;
export type ApiKey = Omit<Dated<typeof apiKeys.$inferSelect>, "key">;
export type Suppressed = Dated<typeof suppression.$inferSelect>;

export class ApiError extends Error {}

export async function api<T>(url: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {};
  const res = await fetch(url, {
    ...rest,
    headers: { ...(json !== undefined ? { "content-type": "application/json" } : {}), ...rest.headers },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError((data as { error?: string }).error ?? `Request failed (${res.status})`);
  return data as T;
}

export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return "never";
  const s = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export const PIPELINE = [
  { id: "new", label: "New", chip: "" },
  { id: "shortlisted", label: "Shortlisted", chip: "chip-amber" },
  { id: "contacted", label: "Contacted", chip: "chip-violet" },
  { id: "replied", label: "Replied", chip: "chip-lime" },
  { id: "won", label: "Won", chip: "chip-lime" },
  { id: "archived", label: "Archived", chip: "" },
];

export const cn = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

export type CampaignStatsT = {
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
  sentToday: number;
};

export type CampaignWithStats = Campaign & { stats: CampaignStatsT };

export type AgentEvent = { id: number; campaignId: number | null; campaignName?: string | null; kind: string; text: string; createdAt: string };

/** Stable accent colour per campaign so the same campaign looks the same on every page. */
const PALETTE = ["#c8ff3e", "#8f7bff", "#ff7a59", "#38bdf8", "#fbbf24", "#f472b6", "#34d399", "#a3a3ff"];
export const campaignColor = (id: number) => PALETTE[Math.abs(id) % PALETTE.length];

export const statusChip = (s: string) => (s === "active" ? "chip-lime" : s === "paused" ? "chip-amber" : "");
