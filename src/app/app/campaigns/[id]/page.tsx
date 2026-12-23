"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, Check, Mail, Pause, Play, Radar, RefreshCw, Rocket, Save, Sparkles, Square, Trash2 } from "lucide-react";
import { PageHeader, Spinner, useToast } from "@/components/ui";
import { api, cn, statusChip, timeAgo, type AgentEvent, type Campaign, type CampaignStatsT, type Job, type Lead } from "@/lib/client";

type Detail = { campaign: Campaign; stats: CampaignStatsT; events: AgentEvent[]; jobs: Job[]; topLeads: Lead[] };
type Snap = { settings: { enabled: boolean; mode: "send" | "draft" }; aiReady: boolean; emailConfigured: boolean; activeCampaigns?: { id: number; name: string }[] };

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div>
      <label className="label">{label}</label>
      {children}
      {hint && <div className="mt-1.5 text-[11px] leading-snug text-[var(--muted)]">{hint}</div>}
    </div>
  );
}

const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);

export default function CampaignPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const toast = useToast();
  const [d, setD] = useState<Detail | null>(null);
  const [snap, setSnap] = useState<Snap | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [mode, setMode] = useState<"draft" | "send">("draft");
  const [confirm, setConfirm] = useState(false);
  const [brief, setBrief] = useState<Campaign | null>(null);
  const [queries, setQueries] = useState("");
  const [keywords, setKeywords] = useState("");
  const [flags, setFlags] = useState("");
  const [angle, setAngle] = useState("");
  const [followAngle, setFollowAngle] = useState("");
  const [paste, setPaste] = useState("");
  const [limit, setLimit] = useState(30);
  const [tab, setTab] = useState<"playbook" | "brief">("playbook");
  const consoleRef = useRef<HTMLDivElement>(null);
  const loaded = useRef(false);

  const hydrate = useCallback((x: Detail) => {
    setBrief(x.campaign);
    const s = x.campaign.strategy;
    setQueries((s?.searchQueries ?? []).join("\n"));
    setKeywords((s?.keywords ?? []).join(", "));
    setFlags((s?.redFlags ?? []).join(", "));
    setAngle(s?.emailAngle ?? "");
    setFollowAngle(s?.followUpAngle ?? "");
  }, []);

  const load = useCallback(async () => {
    const x = await api<Detail>(`/api/campaigns/${id}`);
    setD(x);
    if (!loaded.current) {
      loaded.current = true;
      hydrate(x);
    }
    api<Snap>("/api/autopilot").then(setSnap).catch(() => {});
  }, [id, hydrate]);

  useEffect(() => {
    load().catch(() => router.replace("/app/campaigns"));
  }, [load, router]);

  const live = d?.jobs.find((j) => j.status === "running" || j.status === "stopping") ?? null;
  useEffect(() => {
    const t = setInterval(() => void load().catch(() => {}), live ? 2000 : 8000);
    return () => clearInterval(t);
  }, [load, live]);

  useEffect(() => {
    if (consoleRef.current) consoleRef.current.scrollTop = consoleRef.current.scrollHeight;
  }, [d?.jobs[0]?.log.length]);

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

  if (!d || !brief) return <div className="grid place-items-center py-40"><Spinner className="h-6 w-6 text-lime" /></div>;
  const c = d.campaign;
  const st = d.stats;
  const s = c.strategy;
  const warnings: ReactNode[] = [];
  const globalDraft = !!snap?.settings.enabled && snap.settings.mode === "draft";
  const others = (snap?.activeCampaigns ?? []).filter((x) => x.id !== c.id);
  if (snap && !snap.aiReady) warnings.push(<span key="ai">No Gemini key — leads are keyword-scored and emails use the template. <Link href="/app/settings?tab=ai" className="underline">Add a free key</Link>.</span>);
  if (snap && !snap.emailConfigured) warnings.push(<span key="em">Email delivery isn&apos;t set up — the agent can hunt and draft, but not send. <Link href="/app/settings?tab=email" className="underline">Connect Brevo</Link>.</span>);

  const saveStrategy = () =>
    run("strategy", async () => {
      await api(`/api/campaigns/${id}`, {
        method: "PATCH",
        json: { strategy: { searchQueries: lines(queries), keywords: keywords.split(",").map((x) => x.trim()).filter(Boolean), redFlags: flags.split(",").map((x) => x.trim()).filter(Boolean), emailAngle: angle, followUpAngle: followAngle } },
      });
      await load();
      toast("Playbook saved");
    });

  const saveBrief = () =>
    run("brief", async () => {
      await api(`/api/campaigns/${id}`, {
        method: "PATCH",
        json: { name: brief.name, target: brief.target, offer: brief.offer, approach: brief.approach, ctaUrl: brief.ctaUrl, regions: brief.regions, tone: brief.tone, analyzers: brief.analyzers, minFit: brief.minFit, followUpDays: brief.followUpDays, maxFollowUps: brief.maxFollowUps, seedDomains: brief.seedDomains.join(" "), dailyCap: brief.dailyCap, reviewFirst: brief.reviewFirst },
      });
      await load();
      toast("Brief saved — regenerate the playbook if the target or offer changed a lot");
    });

  const regenerate = () =>
    run("regen", async () => {
      const r = await api<{ aiError: string | null }>(`/api/campaigns/${id}/strategy`, { method: "POST" });
      loaded.current = false;
      await load();
      toast(r.aiError ? `Basic playbook built (AI unavailable: ${r.aiError.slice(0, 90)})` : "Fresh AI playbook generated", r.aiError ? "info" : "ok");
    });

  const launch = () =>
    run("launch", async () => {
      // autopilot already auto-sending for other campaigns? "review first" then applies to this campaign only
      const reviewFirst = mode === "draft" && !!snap?.settings.enabled && snap.settings.mode === "send";
      await api(`/api/campaigns/${id}`, { method: "PATCH", json: { status: "active", reviewFirst } });
      if (!snap?.settings.enabled) await api("/api/autopilot", { method: "POST", json: { action: "start", confirm: true, settings: { mode } } });
      await load();
      toast("Agent launched — it's hunting now");
    });

  const setStatus = (status: "paused" | "active") =>
    run("status", async () => {
      await api(`/api/campaigns/${id}`, { method: "PATCH", json: { status } });
      await load();
      toast(status === "paused" ? "Campaign paused" : "Campaign resumed");
    });

  const hunt = (mode: "discover" | "urls") =>
    run("hunt", async () => {
      await api(`/api/campaigns/${id}/hunt`, { method: "POST", json: mode === "urls" ? { mode, targets: paste } : { mode, limit } });
      if (mode === "urls") setPaste("");
      await load();
      toast("Hunt started");
    });

  const stop = () => run("stop", async () => { if (live) await api(`/api/jobs/${live.id}/stop`, { method: "POST" }); await load(); });

  const remove = () =>
    run("del", async () => {
      if (!confirm_("Delete this campaign and all of its leads and messages?")) return;
      await api(`/api/campaigns/${id}`, { method: "DELETE" });
      router.replace("/app/campaigns");
    });

  const funnel = [
    { l: "Discovered", v: st.leads },
    { l: "Qualified", v: st.qualified },
    { l: "Reachable", v: st.withEmail },
    { l: "Emailed", v: st.sent },
    { l: "Replied", v: st.replied + st.won },
    { l: "Won", v: st.won },
  ];

  return (
    <div>
      <PageHeader
        eyebrow={<Link href="/app/campaigns" className="hover:text-white">← Campaigns</Link>}
        title={c.name}
        sub={c.target}
        actions={
          <>
            <span className={cn("chip", statusChip(c.status))}>{c.status === "active" && <span className="live-dot" />}{c.status}</span>
            <Link href={`/app/outreach?campaign=${c.id}`} className="btn"><Mail className="h-4 w-4" /> Outreach{st.drafts > 0 && <span className="rounded-full bg-white/10 px-1.5 text-[10px] tabular-nums">{st.drafts}</span>}</Link>
            {c.status === "active" && <button className="btn" disabled={!!busy} onClick={() => setStatus("paused")}><Pause className="h-4 w-4" /> Pause</button>}
            {c.status === "paused" && <button className="btn btn-primary" disabled={!!busy} onClick={() => setStatus("active")}><Play className="h-4 w-4" /> Resume</button>}
            <button className="btn btn-icon" disabled={!!busy} onClick={remove} aria-label="Delete campaign"><Trash2 className="h-4 w-4" /></button>
          </>
        }
      />

      {warnings.length > 0 && (
        <div data-reveal className="mb-5 space-y-2 rounded-2xl border border-amber/30 bg-amber/10 p-4 text-sm text-amber">
          {warnings.map((w, i) => <div key={i} className="flex items-start gap-3"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{w}</div>)}
        </div>
      )}

      <div data-reveal className="mb-6 grid grid-cols-3 gap-3 md:grid-cols-6">
        {funnel.map((x, i) => (
          <div key={x.l} className="card p-4">
            <div className={cn("text-2xl font-semibold tabular-nums", i === 1 && "text-lime", i === 3 && "text-violet")}>{x.v}</div>
            <div className="text-[10px] tracking-widest text-[var(--muted)] uppercase">{x.l}</div>
          </div>
        ))}
      </div>

      {c.status === "draft" && (
        <div data-reveal className="card glow-border mb-6 p-6">
          <div className="flex flex-wrap items-center justify-between gap-5">
            <div className="max-w-xl">
              <div className="flex items-center gap-2 text-lg font-semibold"><Rocket className="h-5 w-5 text-lime" /> Ready to launch?</div>
              <p className="mt-1 text-sm text-[var(--muted)]">Review the playbook below, then launch. The agent will hunt for leads, qualify them against your brief, and {mode === "send" ? "write and send emails on its own" : "write drafts for you to approve"}.</p>
            </div>
            <div className="flex flex-col gap-3">
              <div className="seg">
                <button type="button" data-active={mode === "draft"} onClick={() => setMode("draft")}>Review drafts first</button>
                <button type="button" data-active={mode === "send" && !globalDraft} disabled={globalDraft} title={globalDraft ? "Autopilot is set to drafts-only in Settings" : undefined} onClick={() => setMode("send")}>Fully automatic</button>
              </div>
              {others.length > 0 && <div className="max-w-xs text-[11px] leading-snug text-[var(--muted)]">Runs alongside {others.length} other active campaign{others.length === 1 ? "" : "s"}: {others.slice(0, 3).map((x) => x.name).join(", ")}{others.length > 3 ? "…" : ""}. Hunting and sending capacity is shared fairly.</div>}
              {mode === "send" && !snap?.settings.enabled && (
                <label className="flex max-w-xs cursor-pointer items-start gap-2 text-[11px] leading-snug text-[var(--muted)]">
                  <input type="checkbox" className="mt-0.5 accent-[#c8ff3e]" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />
                  Emails will be sent without individual review and I may lawfully contact these recipients.
                </label>
              )}
              <button className="btn btn-primary h-11" disabled={!!busy || (mode === "send" && !snap?.settings.enabled && !confirm)} onClick={launch}>{busy === "launch" ? <Spinner /> : <Rocket className="h-4 w-4" />} Launch agent</button>
            </div>
          </div>
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <div className="space-y-6">
          <div data-reveal className="card card-pad">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div className="seg">
                <button type="button" data-active={tab === "playbook"} onClick={() => setTab("playbook")}>Playbook</button>
                <button type="button" data-active={tab === "brief"} onClick={() => setTab("brief")}>Brief & rules</button>
              </div>
              <button className="btn btn-sm btn-violet" disabled={!!busy} onClick={regenerate}>{busy === "regen" ? <Spinner /> : <Sparkles className="h-3.5 w-3.5" />} Regenerate with AI</button>
            </div>

            {tab === "playbook" && s && (
              <div className="space-y-4">
                <div className="rounded-xl border border-[var(--line)] bg-black/25 p-4 text-sm leading-relaxed">
                  <div className="mb-1 flex items-center gap-2 text-xs text-[var(--muted)]">Strategy by {s.generatedBy === "template" ? "template (no AI)" : s.generatedBy} · {timeAgo(s.generatedAt)}</div>
                  {s.summary}
                  <div className="mt-2 text-[13px] text-[var(--muted)]"><b className="text-white">Ideal customer:</b> {s.idealCustomer}</div>
                </div>
                <Field label="Search queries" hint="One per line. The agent walks through these (and their regional variants) to find new sites.">
                  <textarea className="input min-h-40 font-mono text-[13px]" value={queries} onChange={(e) => setQueries(e.target.value)} />
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Match keywords" hint="Comma separated."><textarea className="input min-h-20 text-[13px]" value={keywords} onChange={(e) => setKeywords(e.target.value)} /></Field>
                  <Field label="Red flags" hint="Signals of a bad fit."><textarea className="input min-h-20 text-[13px]" value={flags} onChange={(e) => setFlags(e.target.value)} /></Field>
                </div>
                <Field label="Email angle"><textarea className="input min-h-20" value={angle} onChange={(e) => setAngle(e.target.value)} /></Field>
                <Field label="Follow-up angle"><textarea className="input min-h-16" value={followAngle} onChange={(e) => setFollowAngle(e.target.value)} /></Field>
                <button className="btn btn-primary" disabled={!!busy} onClick={saveStrategy}>{busy === "strategy" ? <Spinner /> : <Check className="h-4 w-4" />} Save playbook</button>
              </div>
            )}

            {tab === "brief" && (
              <div className="space-y-4">
                <Field label="Campaign name"><input className="input" value={brief.name} onChange={(e) => setBrief({ ...brief, name: e.target.value })} /></Field>
                <Field label="Who / what to hunt"><textarea className="input min-h-24" value={brief.target} onChange={(e) => setBrief({ ...brief, target: e.target.value })} /></Field>
                <Field label="What you promote"><textarea className="input min-h-24" value={brief.offer} onChange={(e) => setBrief({ ...brief, offer: e.target.value })} /></Field>
                <Field label="How to market it"><textarea className="input min-h-20" value={brief.approach} onChange={(e) => setBrief({ ...brief, approach: e.target.value })} /></Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Link"><input className="input" value={brief.ctaUrl} onChange={(e) => setBrief({ ...brief, ctaUrl: e.target.value })} /></Field>
                  <Field label="Regions"><input className="input" value={brief.regions} onChange={(e) => setBrief({ ...brief, regions: e.target.value })} /></Field>
                  <Field label="Tone"><input className="input" value={brief.tone} onChange={(e) => setBrief({ ...brief, tone: e.target.value })} /></Field>
                  <Field label={`Minimum fit: ${brief.minFit}`}><input type="range" min={30} max={90} step={5} value={brief.minFit} onChange={(e) => setBrief({ ...brief, minFit: Number(e.target.value) })} className="mt-3 w-full accent-[#c8ff3e]" /></Field>
                  <Field label="Follow up after (days, 0 = never)"><input className="input" type="number" min={0} max={30} value={brief.followUpDays} onChange={(e) => setBrief({ ...brief, followUpDays: Number(e.target.value) })} /></Field>
                  <Field label="Max follow-ups"><input className="input" type="number" min={0} max={3} value={brief.maxFollowUps} onChange={(e) => setBrief({ ...brief, maxFollowUps: Number(e.target.value) })} /></Field>
                  <Field label="Autopilot emails per day (0 = no limit)" hint="Keeps this campaign from using up the shared daily cap."><input className="input" type="number" min={0} max={500} value={brief.dailyCap} onChange={(e) => setBrief({ ...brief, dailyCap: Number(e.target.value) })} /></Field>
                </div>
                <Field label="Known starting sites"><textarea className="input min-h-16 text-[13px]" value={brief.seedDomains.join(" ")} onChange={(e) => setBrief({ ...brief, seedDomains: e.target.value.split(/[\s,;]+/).filter(Boolean) })} /></Field>
                <label className="flex cursor-pointer items-start gap-3 text-xs leading-relaxed text-[var(--muted)]">
                  <input type="checkbox" className="mt-0.5 accent-[#c8ff3e]" checked={brief.reviewFirst} onChange={(e) => setBrief({ ...brief, reviewFirst: e.target.checked })} />
                  Review first — the autopilot only writes drafts for this campaign (you approve them in Outreach), even if other campaigns send automatically.
                </label>
                <label className="flex cursor-pointer items-start gap-3 text-xs leading-relaxed text-[var(--muted)]">
                  <input type="checkbox" className="mt-0.5 accent-[#c8ff3e]" checked={brief.analyzers.includes("shopify_stock")} onChange={(e) => setBrief({ ...brief, analyzers: e.target.checked ? ["shopify_stock"] : [] })} />
                  Shopify stock analyzer — only keep stores with mixed sold-out / in-stock catalogs.
                </label>
                <button className="btn btn-primary" disabled={!!busy} onClick={saveBrief}>{busy === "brief" ? <Spinner /> : <Save className="h-4 w-4" />} Save brief</button>
              </div>
            )}
          </div>
        </div>

        <div className="space-y-6">
          <div data-reveal className="card card-pad">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2 font-semibold"><Radar className="h-4 w-4 text-lime" /> Hunt now</div>
              {live && <button className="btn btn-sm btn-danger" onClick={stop} disabled={busy === "stop"}><Square className="h-3.5 w-3.5" /> Stop</button>}
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <div>
                <label className="label">Sites to check</label>
                <select className="input w-28" value={limit} onChange={(e) => setLimit(Number(e.target.value))}>{[10, 20, 30, 50, 100].map((n) => <option key={n}>{n}</option>)}</select>
              </div>
              <button className="btn btn-primary" disabled={!!busy || !!live} onClick={() => hunt("discover")}>{live ? <Spinner /> : <Radar className="h-4 w-4" />} Discover leads</button>
            </div>
            <div className="mt-4">
              <label className="label">Or paste sites to scan</label>
              <textarea className="input min-h-16 text-[13px]" placeholder="example.com, another-shop.co.uk …" value={paste} onChange={(e) => setPaste(e.target.value)} />
              <button className="btn btn-sm mt-2" disabled={!!busy || !!live || !paste.trim()} onClick={() => hunt("urls")}>Scan these</button>
            </div>
            {d.jobs[0] && (
              <div className="mt-5">
                <div className="mb-1.5 flex items-center justify-between text-xs text-[var(--muted)]">
                  <span className="truncate">{d.jobs[0].label}</span>
                  <span>{d.jobs[0].processed}/{d.jobs[0].total} · {d.jobs[0].found} qualified</span>
                </div>
                <div className="mb-2 h-1.5 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-lime transition-all duration-700" style={{ width: `${d.jobs[0].total ? (d.jobs[0].processed / d.jobs[0].total) * 100 : live ? 5 : 100}%` }} /></div>
                <div ref={consoleRef} className="console max-h-56 overflow-y-auto">
                  {d.jobs[0].log.map((l, i) => <div key={i} className={cn(l.includes("✓") && "text-lime", l.includes("✕") && "text-coral/80")}>{l}</div>)}
                </div>
              </div>
            )}
          </div>

          <div data-reveal className="card card-pad">
            <div className="mb-3 flex items-center justify-between">
              <div className="font-semibold">Best leads</div>
              <Link href={`/app/leads?campaign=${c.id}`} className="text-xs text-[var(--muted)] hover:text-lime">View all →</Link>
            </div>
            {d.topLeads.length === 0 ? <p className="text-sm text-[var(--muted)]">No leads yet — run a hunt.</p> : (
              <div className="space-y-2">
                {d.topLeads.map((l) => (
                  <Link key={l.id} href={`/app/leads?campaign=${c.id}&q=${encodeURIComponent(l.domain)}`} className="flex items-center gap-3 rounded-xl border border-[var(--line)] bg-black/20 px-3.5 py-2.5 text-sm transition hover:border-white/25">
                    <span className={cn("w-8 text-center text-sm font-bold tabular-nums", l.fit >= 75 ? "text-lime" : l.fit >= 45 ? "text-amber" : "text-[var(--muted)]")}>{l.fit}</span>
                    <span className="min-w-0 flex-1"><span className="block truncate font-medium">{l.name ?? l.domain}</span><span className="block truncate text-[11px] text-[var(--muted)]">{l.fitReason ?? l.domain}</span></span>
                    {l.qualified && <span className="chip chip-lime py-0">match</span>}
                  </Link>
                ))}
              </div>
            )}
          </div>

          <div data-reveal className="card card-pad">
            <div className="mb-3 font-semibold">Agent activity</div>
            {d.events.length === 0 ? <p className="text-sm text-[var(--muted)]">Nothing yet.</p> : (
              <ol className="space-y-2.5">
                {d.events.map((e) => (
                  <li key={e.id} className="flex gap-3 text-[13px]">
                    <span className={cn("mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full", e.kind === "send" ? "bg-violet" : e.kind === "hunt" ? "bg-lime" : e.kind === "warn" ? "bg-amber" : "bg-white/40")} />
                    <span className="min-w-0 flex-1 leading-snug">{e.text}</span>
                    <span className="shrink-0 text-[11px] text-[var(--muted)]">{timeAgo(e.createdAt)}</span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function confirm_(msg: string) {
  return typeof window !== "undefined" && window.confirm(msg);
}
