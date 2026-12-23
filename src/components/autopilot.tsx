"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Bot, Check, CircleAlert, Pause, Play, Radar, RefreshCw, Save, Square } from "lucide-react";
import { CampaignDot } from "@/components/campaign-picker";
import { Spinner, useToast } from "@/components/ui";
import { api, cn, timeAgo } from "@/lib/client";

export type AutopilotConfig = {
  enabled: boolean;
  mode: "send" | "draft";
  cycleMinutes: number;
  scanPerCycle: number;
  sendsPerCycle: number;
  spacingSeconds: number;
  windowStart: number;
  windowEnd: number;
  requireAi: boolean;
  phase: string | null;
  sendPhase: string | null;
  sendNote: string | null;
  lastSendAt: string | null;
  lastCycleAt: string | null;
  nextCycleAt: string | null;
  lastResult: string | null;
  cycles: number;
  totalScanned: number;
  totalFound: number;
  totalSent: number;
};

export type AutopilotSnap = {
  settings: AutopilotConfig;
  running: boolean;
  sending?: boolean;
  ready: number;
  sentToday: number;
  dailyCap: number;
  emailConfigured: boolean;
  aiReady: boolean;
  activeCampaigns?: { id: number; name: string }[];
  campaigns?: SnapCampaign[];
};

export type SnapCampaign = {
  id: number;
  name: string;
  status: string;
  ready: number;
  sentToday: number;
  dailyCap: number;
  reviewFirst: boolean;
  hunting: boolean;
};

function useAutopilot() {
  const [snap, setSnap] = useState<AutopilotSnap | null>(null);
  const refresh = useCallback(() => api<AutopilotSnap>("/api/autopilot").then(setSnap).catch(() => {}), []);
  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 4000);
    return () => clearInterval(t);
  }, [refresh]);
  return { snap, setSnap, refresh };
}

function Check1({ ok, label, hint, href }: { ok: boolean; label: string; hint?: string; href?: string }) {
  const body = (
    <span className={cn("flex items-center gap-2 text-xs", ok ? "text-lime" : "text-amber")}>
      {ok ? <Check className="h-3.5 w-3.5" /> : <CircleAlert className="h-3.5 w-3.5" />}
      <span className={ok ? "text-white" : ""}>{label}</span>
      {!ok && hint && <span className="text-[var(--muted)]">— {hint}</span>}
    </span>
  );
  return href && !ok ? <Link href={href} className="hover:underline">{body}</Link> : body;
}

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="rounded-xl border border-[var(--line)] bg-black/25 px-3 py-2.5">
      <div className="text-[11px] text-[var(--muted)]">{label}</div>
      <div className="text-lg font-semibold tabular-nums">{value}</div>
    </div>
  );
}

function StatusChip({ snap }: { snap: AutopilotSnap }) {
  const s = snap.settings;
  if (!s.enabled) return <span className="chip">OFF</span>;
  const busy = snap.running || !!snap.sending;
  return <span className={cn("chip", busy ? "chip-violet" : "chip-lime")}>{busy ? "WORKING" : "ON"}</span>;
}

/** Small card for the dashboard. */
export function AutopilotMini() {
  const toast = useToast();
  const { snap, setSnap } = useAutopilot();
  const [busy, setBusy] = useState(false);
  if (!snap) return <div className="card card-pad mb-6 h-24 animate-pulse" />;
  const s = snap.settings;
  const act = async (action: "stop" | "run" | "start") => {
    setBusy(true);
    try {
      setSnap(await api<AutopilotSnap>("/api/autopilot", { method: "POST", json: { action, confirm: true } }));
      if (action === "stop") toast("Autopilot stopped");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed", "err");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div data-reveal className="card card-pad mb-6 flex flex-col gap-4 md:flex-row md:items-center">
      <div className="flex items-center gap-3">
        <div className="grid h-11 w-11 place-items-center rounded-xl bg-white/5"><Bot className={cn("h-5 w-5", s.enabled ? "text-lime" : "text-[var(--muted)]")} /></div>
        <div>
          <div className="flex items-center gap-2 font-semibold">Autopilot <StatusChip snap={snap} /></div>
          <div className="max-w-md truncate text-xs text-[var(--muted)]">
            {s.enabled ? (s.sendNote ?? s.sendPhase ?? s.phase ?? "Running") : "Finds leads, writes with Gemini and emails them through Brevo — nonstop while the app runs."}
          </div>
        </div>
      </div>
      <div className="flex flex-1 flex-wrap gap-x-6 gap-y-1 text-xs text-[var(--muted)] md:justify-center">
        <span><b className="text-white">{s.totalScanned}</b> scanned</span>
        <span><b className="text-white">{s.totalFound}</b> qualified leads</span>
        <span><b className="text-white">{s.totalSent}</b> sent by autopilot</span>
        <span><b className="text-white">{snap.activeCampaigns?.length ?? 0}</b> active campaign{snap.activeCampaigns?.length === 1 ? "" : "s"}</span>
        <span><b className="text-white">{snap.ready}</b> leads ready</span>
        <span><b className="text-white">{snap.sentToday}/{snap.dailyCap}</b> sent today</span>
      </div>
      <div className="flex gap-2">
        {s.enabled ? (
          <>
            <button className="btn" disabled={busy || snap.running} onClick={() => act("run")}>{busy ? <Spinner /> : <RefreshCw className="h-4 w-4" />} Run now</button>
            <button className="btn btn-danger" disabled={busy} onClick={() => act("stop")}><Square className="h-4 w-4" /> Stop</button>
          </>
        ) : (
          <Link href="/app/settings?tab=autopilot" className="btn btn-primary"><Play className="h-4 w-4" /> Set up autopilot</Link>
        )}
      </div>
    </div>
  );
}

/** Every non-draft campaign the autopilot knows about, with live numbers and a pause / resume switch. */
function CampaignLanes({ snap, onChanged }: { snap: AutopilotSnap; onChanged: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState<number | null>(null);
  const list = snap.campaigns ?? [];
  const toggle = async (c: SnapCampaign) => {
    setBusy(c.id);
    try {
      await api(`/api/campaigns/${c.id}`, { method: "PATCH", json: { status: c.status === "active" ? "paused" : "active" } });
      toast(c.status === "active" ? `“${c.name}” paused` : `“${c.name}” resumed`);
      onChanged();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed", "err");
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="rounded-2xl border border-[var(--line)] bg-black/20 p-4">
      <div className="mb-3 text-xs leading-relaxed text-[var(--muted)]">
        {list.some((c) => c.status === "active") ? (
          <>Every <b className="text-white">active</b> campaign is worked on at the same time: they share the scan budget, each one has its own email budget, and email slots are handed out one lead per campaign in turn. Emailing runs on its own timer, so a long hunt never holds emails back.</>
        ) : (
          <>No active campaigns yet — activate one from the <Link href="/app/campaigns" className="underline">Campaigns</Link> page.</>
        )}
      </div>
      {list.length > 0 && (
        <div className="space-y-2">
          {list.map((c) => (
            <div key={c.id} className={cn("flex flex-wrap items-center gap-3 rounded-xl border border-[var(--line)] bg-black/25 px-3.5 py-2.5 text-sm", c.status !== "active" && "opacity-60")}>
              <Link href={`/app/campaigns/${c.id}`} className="flex min-w-0 flex-1 items-center gap-2 font-medium hover:text-lime">
                <CampaignDot id={c.id} />
                <span className="truncate">{c.name}</span>
                {c.hunting && <Radar className="h-3.5 w-3.5 shrink-0 animate-pulse text-lime" />}
              </Link>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--muted)]">
                <span><b className="text-white tabular-nums">{c.ready}</b> ready</span>
                <span><b className="text-white tabular-nums">{c.sentToday}</b>{c.dailyCap > 0 ? `/${c.dailyCap}` : ""} sent today</span>
                {c.reviewFirst && <span className="chip py-0">review first</span>}
              </div>
              <button className="btn btn-sm" disabled={busy === c.id} onClick={() => toggle(c)}>
                {busy === c.id ? <Spinner /> : c.status === "active" ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                {c.status === "active" ? "Pause" : "Resume"}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Num({ label, hint, value, min, max, onChange }: { label: string; hint?: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  return (
    <div>
      <label className="label">{label}</label>
      <input className="input" type="number" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      {hint && <div className="mt-1.5 text-[11px] leading-snug text-[var(--muted)]">{hint}</div>}
    </div>
  );
}

/** Full control panel for Settings → Autopilot. */
export function AutopilotPanel() {
  const toast = useToast();
  const { snap, setSnap, refresh } = useAutopilot();
  const refreshNow = refresh;
  const [cfg, setCfg] = useState<AutopilotConfig | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);

  useEffect(() => {
    if (snap && !cfg) setCfg(snap.settings);
  }, [snap, cfg]);

  if (!snap || !cfg) return <div className="grid place-items-center py-24"><Spinner className="h-6 w-6 text-lime" /></div>;
  const live = snap.settings;
  const upd = (p: Partial<AutopilotConfig>) => setCfg({ ...cfg, ...p });

  const call = async (name: string, action: string, msg: string) => {
    setBusy(name);
    try {
      setSnap(await api<AutopilotSnap>("/api/autopilot", { method: "POST", json: { action, settings: cfg, confirm } }));
      toast(msg);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed", "err");
    } finally {
      setBusy(null);
    }
  };

  const next = live.nextCycleAt ? Math.max(0, Math.round((new Date(live.nextCycleAt).getTime() - Date.now()) / 60000)) : null;

  return (
    <div data-pane className="space-y-5">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-semibold">Autopilot <StatusChip snap={snap} /></h2>
        <p className="text-sm text-[var(--muted)]">
          While this app is running, it keeps looping: <b className="text-white">find new leads</b> for your active campaigns (free web search) → <b className="text-white">qualify them against your brief</b> →
          <b className="text-white"> write a personal email with Gemini</b> → <b className="text-white">send via Brevo</b> → <b className="text-white">follow up</b>. Small batches, spaced out, always inside your free-tier limits.
        </p>
      </div>

      <div className="grid gap-2 rounded-2xl border border-[var(--line)] bg-black/20 p-4 sm:grid-cols-2">
        <Check1 ok={snap.emailConfigured} label="Brevo email delivery" hint="add your API key and sender" href="/app/settings?tab=email" />
        <Check1 ok={snap.aiReady} label="Gemini key available" hint="add a free key" href="/app/settings?tab=ai" />
        <Check1 ok label={`${snap.ready} leads ready to contact`} />
        <Check1 ok label={`${snap.sentToday}/${snap.dailyCap} emails sent today`} />
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Cycles run" value={live.cycles} />
        <Stat label="Sites scanned" value={live.totalScanned} />
        <Stat label="Qualified leads" value={live.totalFound} />
        <Stat label="Emails sent" value={live.totalSent} />
      </div>

      {live.enabled && (
        <div className="rounded-xl border border-[var(--line)] bg-black/25 px-4 py-3 text-sm">
          <div className="flex items-center gap-2">{snap.running && <Spinner className="h-3.5 w-3.5 text-lime" />}<span><b className="text-white">Hunting:</b> {live.phase ?? "Running"}</span></div>
          <div className="mt-1 flex items-center gap-2">{snap.sending && <Spinner className="h-3.5 w-3.5 text-lime" />}<span><b className="text-white">Emailing:</b> {live.sendPhase ?? (live.sendNote ? "Paused" : "Idle — checking for leads every few seconds")}</span></div>
          {live.sendNote && <div className="mt-1 flex items-start gap-1.5 text-xs text-amber"><CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" /><span>{live.sendNote}</span></div>}
          {!snap.running && next !== null && <div className="mt-1 text-xs text-[var(--muted)]">Next cycle in about {next} min · last cycle {timeAgo(live.lastCycleAt)}</div>}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label">What to do with leads</label>
          <select className="input" value={cfg.mode} onChange={(e) => upd({ mode: e.target.value as "send" | "draft" })}>
            <option value="send">Write with Gemini and send automatically</option>
            <option value="draft">Drafts only — I review and send</option>
          </select>
        </div>
        <Num label="Cycle every (minutes)" hint="How often a hunt runs. Emailing runs on its own, continuously, and uses this as its budget window." value={cfg.cycleMinutes} min={2} max={360} onChange={(n) => upd({ cycleMinutes: n })} />
        <Num label="Sites to scan per cycle" hint="Total — shared between the campaigns hunted in that cycle (up to 3 in parallel)." value={cfg.scanPerCycle} min={3} max={60} onChange={(n) => upd({ scanPerCycle: n })} />
        <Num label="Emails per cycle (per campaign)" hint="Every active campaign gets this many emails per cycle, sent independently of hunting. Also limited by each campaign's daily limit and your daily cap in Email delivery." value={cfg.sendsPerCycle} min={1} max={50} onChange={(n) => upd({ sendsPerCycle: n })} />
        <Num label="Seconds between emails" hint="Keeps you under Gemini's free request limit and looks human." value={cfg.spacingSeconds} min={10} max={900} onChange={(n) => upd({ spacingSeconds: n })} />
        <div className="grid grid-cols-2 gap-3">
          <Num label="Send from (hour)" value={cfg.windowStart} min={0} max={23} onChange={(n) => upd({ windowStart: n })} />
          <Num label="Send until (hour)" hint="Server time. Same value = always." value={cfg.windowEnd} min={0} max={23} onChange={(n) => upd({ windowEnd: n })} />
        </div>
      </div>

      <CampaignLanes snap={snap} onChanged={() => void refreshNow()} />

      <label className="flex cursor-pointer items-start gap-3 text-xs leading-relaxed text-[var(--muted)]">
        <input type="checkbox" className="mt-0.5 accent-[#c8ff3e]" checked={cfg.requireAi} onChange={(e) => upd({ requireAi: e.target.checked })} />
        Only send emails personally written by Gemini. If Gemini is rate-limited the autopilot waits for the next cycle instead of falling back to the generic template.
      </label>

      {!live.enabled && cfg.mode === "send" && (
        <label className="flex cursor-pointer items-start gap-3 text-xs leading-relaxed text-[var(--muted)]">
          <input type="checkbox" className="mt-0.5 accent-[#c8ff3e]" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />
          I understand emails will be sent without individual review, and I have confirmed that I may contact these recipients.
        </label>
      )}

      <div className="flex flex-wrap gap-2">
        {live.enabled ? (
          <button className="btn btn-danger" disabled={!!busy} onClick={() => call("stop", "stop", "Autopilot stopped")}>{busy === "stop" ? <Spinner /> : <Square className="h-4 w-4" />} Stop autopilot</button>
        ) : (
          <button className="btn btn-primary" disabled={!!busy || (cfg.mode === "send" && !confirm)} onClick={() => call("start", "start", "Autopilot started")}>{busy === "start" ? <Spinner /> : <Play className="h-4 w-4" />} Start autopilot</button>
        )}
        <button className="btn" disabled={!!busy} onClick={() => call("save", "save", "Autopilot settings saved")}>{busy === "save" ? <Spinner /> : <Save className="h-4 w-4" />} Save settings</button>
        {live.enabled && <button className="btn" disabled={!!busy || snap.running} onClick={() => call("run", "run", "Cycle started")}><RefreshCw className="h-4 w-4" /> Run a cycle now</button>}
      </div>

      {live.lastResult && <div className="text-xs leading-relaxed text-[var(--muted)]">Last cycle: {live.lastResult}</div>}
    </div>
  );
}
