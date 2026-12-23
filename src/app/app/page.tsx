"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Flame, Mail, Megaphone, Plus, Radar, Send, Table2 } from "lucide-react";
import { gsap, useGSAP } from "@/components/gsap";
import { AutopilotMini } from "@/components/autopilot";
import { CampaignDot, CampaignPicker } from "@/components/campaign-picker";
import { Counter, Empty, PageHeader, ScoreRing, useStagger } from "@/components/ui";
import { api, cn, PIPELINE, statusChip, timeAgo, type AgentEvent, type CampaignStatsT, type Lead } from "@/lib/client";

type Stats = {
  totals: { total: number; scanned: number; qualified: number; withEmail: number; hot: number; avgFit: number };
  messages: { sent: number; drafts: number; failed: number; followUps: number };
  suppressed: number;
  days: { d: string; sent: number; found: number }[];
  pipeline: { stage: string; n: number }[];
  top: Lead[];
  events: AgentEvent[];
  campaigns: { id: number; name: string; status: string; dailyCap: number; reviewFirst: boolean; hunting: boolean; stats: CampaignStatsT | null }[];
  runningJobs: number;
};

function smooth(points: [number, number][]) {
  if (points.length < 2) return "";
  let d = `M${points[0][0]},${points[0][1]}`;
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    const cx = (x0 + x1) / 2;
    d += ` C${cx},${y0} ${cx},${y1} ${x1},${y1}`;
  }
  return d;
}

function ActivityChart({ data }: { data: Stats["days"] }) {
  const ref = useRef<SVGSVGElement>(null);
  const W = 640;
  const H = 210;
  const pad = { l: 8, r: 8, t: 16, b: 26 };
  const max = Math.max(4, ...data.flatMap((d) => [d.found, d.sent]));
  const x = (i: number) => pad.l + (i / (data.length - 1)) * (W - pad.l - pad.r);
  const y = (v: number) => H - pad.b - (v / max) * (H - pad.t - pad.b);
  const foundPts = data.map((d, i) => [x(i), y(d.found)] as [number, number]);
  const sentPts = data.map((d, i) => [x(i), y(d.sent)] as [number, number]);
  const foundPath = smooth(foundPts);
  const sentPath = smooth(sentPts);
  const area = `${foundPath} L${x(data.length - 1)},${H - pad.b} L${x(0)},${H - pad.b} Z`;

  useGSAP(
    () => {
      ref.current?.querySelectorAll<SVGPathElement>("[data-draw]").forEach((p, i) => {
        const len = p.getTotalLength();
        gsap.fromTo(p, { strokeDasharray: len, strokeDashoffset: len }, { strokeDashoffset: 0, duration: 1.6, ease: "power2.inOut", delay: 0.2 + i * 0.2 });
      });
      gsap.fromTo("[data-area]", { opacity: 0 }, { opacity: 1, duration: 1.4, delay: 0.8 });
      gsap.fromTo("[data-pt]", { scale: 0, transformOrigin: "center" }, { scale: 1, duration: 0.4, stagger: 0.04, delay: 1.2, ease: "back.out(3)" });
    },
    { scope: ref, dependencies: [foundPath, sentPath] },
  );

  return (
    <svg ref={ref} viewBox={`0 0 ${W} ${H}`} className="h-auto w-full overflow-visible">
      <defs>
        <linearGradient id="areaFound" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#c8ff3e" stopOpacity="0.28" />
          <stop offset="1" stopColor="#c8ff3e" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0, 0.25, 0.5, 0.75, 1].map((t) => (
        <line key={t} x1={pad.l} x2={W - pad.r} y1={pad.t + t * (H - pad.t - pad.b)} y2={pad.t + t * (H - pad.t - pad.b)} stroke="rgba(255,255,255,0.05)" />
      ))}
      <path data-area d={area} fill="url(#areaFound)" />
      <path data-draw d={foundPath} fill="none" stroke="#c8ff3e" strokeWidth="2.5" strokeLinecap="round" />
      <path data-draw d={sentPath} fill="none" stroke="#8f7bff" strokeWidth="2.5" strokeLinecap="round" />
      {foundPts.map(([px, py], i) => (
        <circle key={`f${i}`} data-pt cx={px} cy={py} r="3.2" fill="#c8ff3e" />
      ))}
      {data.map((d, i) =>
        i % 2 === 0 ? (
          <text key={d.d} x={x(i)} y={H - 6} textAnchor="middle" fontSize="10" fill="rgba(235,238,250,0.4)">
            {d.d.slice(5)}
          </text>
        ) : null,
      )}
    </svg>
  );
}

export default function Overview() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [scope, setScope] = useState<number[]>([]);
  const root = useRef<HTMLDivElement>(null);
  const bars = useRef<HTMLDivElement>(null);
  const feed = useRef<HTMLOListElement>(null);

  const scopeKey = scope.join(",");
  useEffect(() => {
    const load = () => api<Stats>(`/api/stats?campaign=${scopeKey}`).then(setStats).catch(() => {});
    load();
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, [scopeKey]);

  useStagger(root, stats ? `ready-${scopeKey}` : "loading", "[data-card]");
  useStagger(feed, stats?.events[0]?.id, "li");
  useGSAP(
    () => {
      if (!stats) return;
      gsap.fromTo("[data-bar]", { scaleX: 0 }, { scaleX: 1, transformOrigin: "left", duration: 1, ease: "power3.out", stagger: 0.07 });
    },
    { scope: bars, dependencies: [stats?.totals.total, scopeKey] },
  );

  const t = stats?.totals;
  const kpis = [
    { l: "Leads discovered", v: t?.total ?? 0, sub: `${t?.scanned ?? 0} scanned` },
    { l: "Qualified matches", v: t?.qualified ?? 0, sub: `avg fit ${t?.avgFit ?? 0}`, color: "text-lime" },
    { l: "Reachable (email)", v: t?.hot ?? 0, sub: `${t?.withEmail ?? 0} have an email`, color: "text-amber" },
    { l: "Emails sent", v: stats?.messages.sent ?? 0, sub: `${stats?.messages.followUps ?? 0} follow-ups`, color: "text-violet" },
  ];
  const maxStage = Math.max(1, ...(stats?.pipeline.map((p) => p.n) ?? [1]));
  const scoped = scope.length > 0;
  const scopeNames = stats?.campaigns.filter((c) => scope.includes(c.id)).map((c) => c.name) ?? [];
  const live = stats?.campaigns.filter((c) => c.hunting).length ?? 0;
  const activeCount = stats?.campaigns.filter((c) => c.status === "active").length ?? 0;

  return (
    <div ref={root}>
      <PageHeader
        eyebrow="Mission control"
        title="Overview"
        sub={scoped ? `Showing ${scopeNames.join(", ") || "selected campaigns"} only.` : `Everything your marketing agent is doing across ${activeCount > 1 ? `${activeCount} active campaigns` : "all campaigns"}${live ? ` — ${live} hunting right now` : ""}.`}
        actions={<Link href="/app/campaigns/new" className="btn btn-primary"><Plus className="h-4 w-4" /> New campaign</Link>}
      />

      <div data-reveal className="mb-6"><AutopilotMini /></div>

      {stats && stats.campaigns.length > 1 && (
        <div data-reveal className="mb-6 flex flex-wrap items-center gap-3">
          <div className="text-[11px] font-semibold tracking-widest text-[var(--muted)] uppercase">View</div>
          <CampaignPicker campaigns={stats.campaigns.map((c) => ({ id: c.id, name: c.name, status: c.status, hunting: c.hunting }))} value={scope} onChange={setScope} />
        </div>
      )}

      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {kpis.map((k) => (
          <div key={k.l} data-card className="card p-5">
            <div className="text-[11px] tracking-widest text-[var(--muted)] uppercase">{k.l}</div>
            <div className={cn("mt-2 text-4xl font-semibold tracking-tight tabular-nums", k.color)}><Counter value={k.v} /></div>
            <div className="mt-1 text-xs text-[var(--muted)]">{k.sub}</div>
          </div>
        ))}
      </div>

      {stats && stats.campaigns.length === 0 && (
        <div data-card className="card mb-6">
          <Empty icon={<Megaphone className="h-6 w-6" />} title="Brief your first campaign" sub="Tell the agent who to reach and what to promote. It does the rest." action={<Link href="/app/campaigns/new" className="btn btn-primary">Brief the agent <ArrowRight className="h-4 w-4" /></Link>} />
        </div>
      )}

      <div className="mb-6 grid gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div data-card className="card card-pad">
          <div className="mb-4 flex items-center justify-between">
            <div className="font-semibold">Last 14 days</div>
            <div className="flex gap-4 text-xs text-[var(--muted)]"><span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-lime" /> qualified leads</span><span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-violet" /> emails sent</span></div>
          </div>
          {stats ? <ActivityChart data={stats.days} /> : <div className="h-[210px] animate-pulse rounded-xl bg-white/5" />}
        </div>

        <div data-card ref={bars} className="card card-pad">
          <div className="mb-4 font-semibold">Pipeline</div>
          <div className="space-y-3">
            {PIPELINE.map((p) => {
              const n = stats?.pipeline.find((x) => x.stage === p.id)?.n ?? 0;
              return (
                <div key={p.id}>
                  <div className="mb-1 flex justify-between text-xs"><span>{p.label}</span><span className="tabular-nums text-[var(--muted)]">{n}</span></div>
                  <div className="h-2 overflow-hidden rounded-full bg-white/5"><div data-bar className="h-full rounded-full bg-lime/80" style={{ width: `${(n / maxStage) * 100}%` }} /></div>
                </div>
              );
            })}
          </div>
          <div className="mt-5 text-xs text-[var(--muted)]">{stats?.messages.drafts ?? 0} drafts waiting · {stats?.suppressed ?? 0} on do-not-contact</div>
        </div>
      </div>

      {stats && stats.campaigns.length > 0 && (
        <div data-card className="card mb-6 overflow-hidden">
          <div className="flex items-center justify-between px-5 pt-5 pb-3">
            <div className="font-semibold">Campaigns side by side</div>
            <Link href="/app/campaigns" className="text-xs text-[var(--muted)] hover:text-lime">Manage →</Link>
          </div>
          <div className="overflow-x-auto">
            <table className="tbl min-w-[860px]">
              <thead>
                <tr><th>Campaign</th><th className="text-right">Leads</th><th className="text-right">Qualified</th><th className="text-right">Ready</th><th className="text-right">Drafts</th><th className="text-right">Sent</th><th className="text-right">Today</th><th className="text-right">Replies</th><th /></tr>
              </thead>
              <tbody>
                {stats.campaigns.map((c) => {
                  const st = c.stats;
                  const replies = (st?.replied ?? 0) + (st?.won ?? 0);
                  const dim = scoped && !scope.includes(c.id);
                  return (
                    <tr key={c.id} className={cn(dim && "opacity-40")}>
                      <td>
                        <Link href={`/app/campaigns/${c.id}`} className="flex items-center gap-2.5 font-medium hover:text-lime">
                          <CampaignDot id={c.id} />
                          <span className="max-w-[240px] truncate">{c.name}</span>
                          {c.hunting && <Radar className="h-3.5 w-3.5 animate-pulse text-lime" />}
                        </Link>
                        <div className="mt-1 flex items-center gap-1.5 pl-[18px]">
                          <span className={cn("chip py-0", statusChip(c.status))}>{c.status}</span>
                          {c.reviewFirst && <span className="chip py-0">review first</span>}
                          {c.dailyCap > 0 && <span className="chip py-0">{c.dailyCap}/day max</span>}
                        </div>
                      </td>
                      <td className="text-right tabular-nums">{st?.leads ?? 0}</td>
                      <td className="text-right tabular-nums text-lime">{st?.qualified ?? 0}</td>
                      <td className="text-right tabular-nums">{st?.ready ?? 0}</td>
                      <td className="text-right tabular-nums">{st?.drafts ?? 0}</td>
                      <td className="text-right tabular-nums text-violet">{st?.sent ?? 0}</td>
                      <td className="text-right tabular-nums">{st?.sentToday ?? 0}{c.dailyCap > 0 ? <span className="text-[var(--muted)]">/{c.dailyCap}</span> : null}</td>
                      <td className="text-right tabular-nums">{replies}{st && st.sent > 0 ? <span className="ml-1 text-[11px] text-[var(--muted)]">{Math.round((replies / st.sent) * 100)}%</span> : null}</td>
                      <td>
                        <div className="flex justify-end gap-1.5">
                          <Link href={`/app/leads?campaign=${c.id}`} className="btn btn-sm btn-icon" title="Leads"><Table2 className="h-3.5 w-3.5" /></Link>
                          <Link href={`/app/outreach?campaign=${c.id}`} className="btn btn-sm btn-icon" title="Outreach"><Mail className="h-3.5 w-3.5" /></Link>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <div data-card className="card card-pad">
          <div className="mb-3 flex items-center justify-between"><div className="flex items-center gap-2 font-semibold"><Flame className="h-4 w-4 text-coral" /> Top leads</div><Link href={`/app/leads?filter=hot${scoped ? `&campaign=${scopeKey}` : ""}`} className="text-xs text-[var(--muted)] hover:text-lime">All →</Link></div>
          <div className="space-y-2">
            {stats?.top.map((l) => (
              <Link key={l.id} href={`/app/leads?open=${l.id}`} className="flex items-center gap-3 rounded-xl border border-[var(--line)] bg-black/20 px-3 py-2 text-sm transition hover:border-white/25">
                <ScoreRing score={l.leadScore} size={36} />
                <span className="min-w-0 flex-1"><span className="block truncate font-medium">{l.name ?? l.domain}</span><span className="block truncate text-[11px] text-[var(--muted)]">{l.category ?? l.domain}{l.campaignName ? ` · ${l.campaignName}` : ""}</span></span>
              </Link>
            ))}
            {stats && stats.top.length === 0 && <p className="text-sm text-[var(--muted)]">Qualified leads will show up here.</p>}
          </div>
        </div>

        <div data-card className="card card-pad">
          <div className="mb-3 flex items-center gap-2 font-semibold"><Send className="h-4 w-4 text-violet" /> Agent activity</div>
          <ol ref={feed} className="space-y-2.5">
            {stats?.events.map((e) => (
              <li key={e.id} className="flex gap-3 text-[13px]">
                <span className={cn("mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full", e.kind === "send" ? "bg-violet" : e.kind === "hunt" ? "bg-lime" : e.kind === "warn" ? "bg-amber" : "bg-white/40")} />
                <span className="min-w-0 flex-1 leading-snug">{e.text}{e.campaignName && !scoped ? <span className="ml-1.5 inline-flex items-center gap-1 text-[11px] text-[var(--muted)]"><CampaignDot id={e.campaignId ?? 0} />{e.campaignName}</span> : null}</span>
                <span className="shrink-0 text-[11px] text-[var(--muted)]">{timeAgo(e.createdAt)}</span>
              </li>
            ))}
            {stats && stats.events.length === 0 && <p className="text-sm text-[var(--muted)]">Nothing yet — launch a campaign.</p>}
          </ol>
        </div>
      </div>
    </div>
  );
}
