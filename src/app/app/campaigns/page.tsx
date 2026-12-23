"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Copy, Mail, Megaphone, Pause, Play, Plus, Radar } from "lucide-react";
import { CampaignDot } from "@/components/campaign-picker";
import { Empty, PageHeader, Spinner, useStagger, useToast } from "@/components/ui";
import { api, cn, statusChip, type CampaignWithStats, type Job } from "@/lib/client";

const FILTERS = ["all", "active", "paused", "draft"] as const;

export default function CampaignsPage() {
  const toast = useToast();
  const router = useRouter();
  const [items, setItems] = useState<CampaignWithStats[] | null>(null);
  const [hunting, setHunting] = useState<number[]>([]);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("all");
  const [busy, setBusy] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const [c, j] = await Promise.all([api<CampaignWithStats[]>("/api/campaigns"), api<Job[]>("/api/jobs?active=1").catch(() => [] as Job[])]);
    setItems(c);
    setHunting(j.map((x) => x.campaignId).filter((x): x is number => x !== null));
  }, []);

  useEffect(() => {
    load().catch(() => setItems([]));
    const t = setInterval(() => void load().catch(() => {}), 6000);
    return () => clearInterval(t);
  }, [load]);

  const shown = useMemo(() => (items ?? []).filter((c) => filter === "all" || c.status === filter), [items, filter]);
  useStagger(ref, `${filter}-${shown.length}`);

  const counts = useMemo(() => {
    const m = { all: items?.length ?? 0, active: 0, paused: 0, draft: 0 };
    for (const c of items ?? []) if (c.status in m) m[c.status as "active" | "paused" | "draft"]++;
    return m;
  }, [items]);

  const run = async (name: string, fn: () => Promise<void>) => {
    setBusy(name);
    try {
      await fn();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Something went wrong", "err");
    } finally {
      setBusy(null);
    }
  };

  const toggle = (e: React.MouseEvent, c: CampaignWithStats) => {
    e.preventDefault();
    e.stopPropagation();
    return run(`t${c.id}`, async () => {
      await api(`/api/campaigns/${c.id}`, { method: "PATCH", json: { status: c.status === "active" ? "paused" : "active" } });
      await load();
      toast(c.status === "active" ? `“${c.name}” paused` : `“${c.name}” resumed`);
    });
  };

  const clone = (e: React.MouseEvent, c: CampaignWithStats) => {
    e.preventDefault();
    e.stopPropagation();
    return run(`c${c.id}`, async () => {
      const r = await api<{ campaign: { id: number } }>(`/api/campaigns/${c.id}/clone`, { method: "POST" });
      toast("Campaign duplicated as a draft");
      router.push(`/app/campaigns/${r.campaign.id}`);
    });
  };

  const bulk = (action: "pause-all" | "resume-all") =>
    run(action, async () => {
      const r = await api<{ changed: number }>("/api/campaigns", { method: "PATCH", json: { action } });
      await load();
      toast(r.changed ? `${r.changed} campaign${r.changed === 1 ? "" : "s"} ${action === "pause-all" ? "paused" : "resumed"}` : "Nothing to change", r.changed ? "ok" : "info");
    });

  return (
    <div>
      <PageHeader
        eyebrow="Campaigns"
        title="Your marketing campaigns"
        sub="Run as many campaigns as you like at once. The autopilot hunts several in parallel and shares the daily sending capacity between them."
        actions={
          <>
            {counts.active > 0 && <button className="btn" disabled={!!busy} onClick={() => bulk("pause-all")}>{busy === "pause-all" ? <Spinner /> : <Pause className="h-4 w-4" />} Pause all</button>}
            {counts.paused > 0 && <button className="btn" disabled={!!busy} onClick={() => bulk("resume-all")}>{busy === "resume-all" ? <Spinner /> : <Play className="h-4 w-4" />} Resume all</button>}
            <Link href="/app/campaigns/new" className="btn btn-primary"><Plus className="h-4 w-4" /> New campaign</Link>
          </>
        }
      />
      {!items ? (
        <div className="grid place-items-center py-32"><Spinner className="h-6 w-6 text-lime" /></div>
      ) : items.length === 0 ? (
        <div data-reveal className="card">
          <Empty icon={<Megaphone className="h-6 w-6" />} title="No campaigns yet" sub="Brief the agent in two minutes — or start from a ready-made preset like the original mixed-stock Shopify hunt." action={<Link href="/app/campaigns/new" className="btn btn-primary">Brief the agent <ArrowRight className="h-4 w-4" /></Link>} />
        </div>
      ) : (
        <>
          <div data-reveal className="mb-5 flex flex-wrap items-center gap-3">
            <div className="seg">
              {FILTERS.map((f) => (
                <button key={f} type="button" className="capitalize" data-active={filter === f} onClick={() => setFilter(f)}>
                  {f} <span className="ml-1 text-[10px] tabular-nums opacity-60">{counts[f]}</span>
                </button>
              ))}
            </div>
            {hunting.length > 0 && <span className="chip chip-lime"><span className="live-dot" /> {new Set(hunting).size} hunting right now</span>}
          </div>
          {shown.length === 0 && <div className="card"><Empty icon={<Megaphone className="h-6 w-6" />} title={`No ${filter} campaigns`} sub="Switch the filter to see the rest." /></div>}
          <div ref={ref} className="grid gap-4 md:grid-cols-2">
            {shown.map((c) => {
              const isHunting = hunting.includes(c.id);
              return (
                <Link key={c.id} href={`/app/campaigns/${c.id}`} data-item className="card card-pad group block transition hover:border-white/25">
                  <div className="mb-3 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-lg font-semibold tracking-tight"><CampaignDot id={c.id} className="h-2.5 w-2.5" /><span className="truncate">{c.name}</span></div>
                      <p className="mt-1 line-clamp-2 text-sm text-[var(--muted)]">{c.target}</p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1.5">
                      <span className={cn("chip", statusChip(c.status))}>{c.status === "active" && <span className="live-dot" />}{c.status}</span>
                      {isHunting && <span className="chip chip-lime py-0"><Radar className="h-3 w-3 animate-pulse" /> hunting</span>}
                    </div>
                  </div>
                  <div className="mt-4 grid grid-cols-4 gap-2 text-center">
                    {[
                      { l: "Leads", v: c.stats.leads },
                      { l: "Qualified", v: c.stats.qualified },
                      { l: "Sent", v: c.stats.sent },
                      { l: "Replied", v: c.stats.replied + c.stats.won },
                    ].map((x) => (
                      <div key={x.l} className="rounded-xl border border-[var(--line)] bg-black/25 py-2.5">
                        <div className="text-xl font-semibold tabular-nums">{x.v}</div>
                        <div className="text-[10px] tracking-widest text-[var(--muted)] uppercase">{x.l}</div>
                      </div>
                    ))}
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--muted)]">
                    <span className="chip py-0">{c.stats.ready} ready to contact</span>
                    {c.stats.drafts > 0 && <span className="chip chip-violet py-0"><Mail className="h-3 w-3" /> {c.stats.drafts} drafts</span>}
                    {c.reviewFirst && <span className="chip py-0">review first</span>}
                    {c.dailyCap > 0 && <span className="chip py-0">{c.stats.sentToday}/{c.dailyCap} today</span>}
                  </div>
                  <div className="mt-4 flex items-center justify-between text-xs text-[var(--muted)]">
                    <span>{c.analyzers.includes("shopify_stock") ? "Shopify stock analyzer on" : "Universal hunt"}</span>
                    <span className="flex items-center gap-1.5">
                      {(c.status === "active" || c.status === "paused") && (
                        <button type="button" className="btn btn-sm" disabled={!!busy} onClick={(e) => toggle(e, c)}>
                          {busy === `t${c.id}` ? <Spinner /> : c.status === "active" ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                          {c.status === "active" ? "Pause" : "Resume"}
                        </button>
                      )}
                      <button type="button" className="btn btn-sm btn-icon" title="Duplicate" aria-label="Duplicate campaign" disabled={!!busy} onClick={(e) => clone(e, c)}>{busy === `c${c.id}` ? <Spinner /> : <Copy className="h-3.5 w-3.5" />}</button>
                      <span className="ml-1 flex items-center gap-1 transition group-hover:text-lime">Open <ArrowRight className="h-3 w-3" /></span>
                    </span>
                  </div>
                </Link>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
