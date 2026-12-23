"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Inbox, Save, Search, Send, Sparkles, Trash2, X } from "lucide-react";
import { gsap } from "@/components/gsap";
import { CampaignDot, CampaignPicker, idsFromParam, type PickerCampaign } from "@/components/campaign-picker";
import { Empty, PageHeader, Spinner, useStagger, useToast } from "@/components/ui";
import { api, cn, timeAgo, type Campaign, type Message } from "@/lib/client";

type Row = { message: Message; lead: { id: number; domain: string; name: string | null; fit: number }; campaign: { id: number; name: string } };
type Counts = { campaignId: number; draft: number; sent: number; failed: number; sentToday: number };
type List = { items: Row[]; counts: Counts[]; sentToday: number; sentTodayFiltered: number; dailyCap: number; configured: boolean };
type Profile = { signature: string; yourName: string; company: string; optOutLine: string };

const TABS = ["draft", "sent", "failed", "all"] as const;

export default function Outreach() {
  const toast = useToast();
  const [tab, setTab] = useState<(typeof TABS)[number]>("draft");
  const [list, setList] = useState<List | null>(null);
  const [camps, setCamps] = useState<Campaign[]>([]);
  const [scope, setScope] = useState<number[]>([]); // selected campaign ids (empty = all)
  const [search, setSearch] = useState("");
  const [dq, setDq] = useState("");
  const [selId, setSelId] = useState<number | null>(null);
  const [form, setForm] = useState({ toEmail: "", subject: "", body: "" });
  const [busy, setBusy] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [typing, setTyping] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const deepLinked = useRef<number | null>(null);

  const scopeKey = scope.join(",");
  const load = useCallback(async () => {
    const qs = new URLSearchParams({ status: tab, campaign: scopeKey, q: dq });
    setList(await api<List>(`/api/messages?${qs}`));
  }, [tab, scopeKey, dq]);

  useEffect(() => {
    load().catch(() => {});
  }, [load]);

  // debounce the search box
  useEffect(() => {
    const t = setTimeout(() => setDq(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  // keep the campaign filter in the URL so it survives reloads and can be shared
  const changeScope = (ids: number[]) => {
    setScope(ids);
    const url = new URL(window.location.href);
    if (ids.length) url.searchParams.set("campaign", ids.join(","));
    else url.searchParams.delete("campaign");
    window.history.replaceState(null, "", url);
  };

  useEffect(() => {
    api<{ profile: Profile }>("/api/settings").then((s) => setProfile(s.profile)).catch(() => {});
    api<Campaign[]>("/api/campaigns").then(setCamps).catch(() => {});
    const initial = idsFromParam(new URLSearchParams(window.location.search).get("campaign"));
    if (initial.length) setScope(initial);
    const m = Number(new URLSearchParams(window.location.search).get("m"));
    if (m) {
      deepLinked.current = m;
      setSelId(m);
    }
  }, []);

  const selected = list?.items.find((r) => r.message.id === selId) ?? null;

  // load the selected message into the editor (with typewriter for fresh AI drafts)
  useEffect(() => {
    if (!selected) return;
    const m = selected.message;
    const fresh = deepLinked.current === m.id && m.author !== "template" && Date.now() - new Date(m.createdAt).getTime() < 60_000;
    deepLinked.current = null;
    setForm({ toEmail: m.toEmail, subject: m.subject, body: fresh ? "" : m.body });
    if (editor.current) gsap.fromTo(editor.current, { opacity: 0.4, y: 10 }, { opacity: 1, y: 0, duration: 0.5, ease: "power3.out" });
    if (fresh) {
      setTyping(true);
      const o = { n: 0 };
      gsap.to(o, {
        n: m.body.length,
        duration: Math.min(3.5, Math.max(1.2, m.body.length / 120)),
        ease: "none",
        onUpdate: () => setForm((f) => ({ ...f, body: m.body.slice(0, Math.round(o.n)) })),
        onComplete: () => setTyping(false),
      });
    }
  }, [selected?.message.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useStagger(listRef, `${tab}-${scopeKey}-${dq}-${list?.items.length}`);

  const locked = selected?.message.status === "sent";
  const dirty = !!selected && (form.toEmail !== selected.message.toEmail || form.subject !== selected.message.subject || form.body !== selected.message.body);
  const capLeft = list ? list.dailyCap - list.sentToday : 0;

  const countsFor = (c: Counts | undefined, t: (typeof TABS)[number]) => (!c ? 0 : t === "all" ? c.draft + c.sent + c.failed : c[t]);
  const chips: PickerCampaign[] = camps.map((c) => ({
    id: c.id,
    name: c.name,
    status: c.status,
    count: countsFor(list?.counts.find((x) => x.campaignId === c.id), tab),
  }));
  const inScope = (list?.counts ?? []).filter((c) => !scope.length || scope.includes(c.campaignId));
  const tabCount = (t: (typeof TABS)[number]) => inScope.reduce((a, c) => a + countsFor(c, t), 0);
  const filtering = scope.length > 0 || !!dq;

  const run = async (name: string, fn: () => Promise<void>) => {
    setBusy(name);
    try {
      await fn();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed", "err");
      load().catch(() => {});
    } finally {
      setBusy(null);
    }
  };

  const save = () =>
    run("save", async () => {
      await api(`/api/messages/${selId}`, { method: "PATCH", json: form });
      await load();
      toast("Draft saved");
    });

  const send = () =>
    run("send", async () => {
      if (!confirm(`Send this email to ${form.toEmail}?\n\nMake sure you have a legitimate reason to contact them.`)) return;
      if (dirty) await api(`/api/messages/${selId}`, { method: "PATCH", json: form });
      await api(`/api/messages/${selId}/send`, { method: "POST" });
      toast(`Sent to ${form.toEmail}`);
      await load();
    });

  const remove = () =>
    run("del", async () => {
      await api(`/api/messages/${selId}`, { method: "DELETE" });
      setSelId(null);
      await load();
      toast("Draft deleted");
    });

  const footer = profile ? [profile.signature || [profile.yourName, profile.company].filter(Boolean).join(" · ") && `— ${[profile.yourName, profile.company].filter(Boolean).join(" · ")}`, profile.optOutLine && `—\n${profile.optOutLine}`].filter(Boolean).join("\n\n") : "";

  return (
    <div>
      <PageHeader
        eyebrow="Outreach"
        title="Drafts & sent mail"
        sub="Edit anything before it goes out. Every send is checked against your do-not-contact list, de-duplicated by recipient and capped per day."
        actions={
          list && (
            <div className="card flex items-center gap-3 px-4 py-2">
              <div className="text-xs text-[var(--muted)]">Today</div>
              <div className="h-1.5 w-24 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-violet transition-all duration-700" style={{ width: `${Math.min(100, (list.sentToday / Math.max(1, list.dailyCap)) * 100)}%` }} /></div>
              <div className="text-sm font-semibold tabular-nums">{list.sentToday}/{list.dailyCap}</div>
              {scope.length > 0 && <div className="border-l border-[var(--line)] pl-3 text-xs text-[var(--muted)]"><b className="text-white tabular-nums">{list.sentTodayFiltered}</b> from selection</div>}
            </div>
          )
        }
      />

      {list && !list.configured && (
        <div data-reveal className="mb-5 flex items-start gap-3 rounded-2xl border border-amber/30 bg-amber/10 p-4 text-sm text-amber">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>Email delivery isn&apos;t set up yet — you can draft and edit, but sending is disabled. <Link href="/app/settings" className="underline">Configure Brevo</Link>.</span>
        </div>
      )}

      <div data-reveal className="card mb-5 space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="text-[11px] font-semibold tracking-widest text-[var(--muted)] uppercase">Campaign</div>
          <div className="relative ml-auto w-full min-w-[220px] sm:w-72">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--muted)]" />
            <input className="input h-9 pl-9 text-[13px]" placeholder="Search domain, name, subject or recipient…" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          {filtering && (
            <button className="btn btn-sm" onClick={() => { changeScope([]); setSearch(""); }}><X className="h-3.5 w-3.5" /> Clear filters</button>
          )}
        </div>
        {camps.length > 0 ? <CampaignPicker campaigns={chips} value={scope} onChange={changeScope} /> : <div className="text-xs text-[var(--muted)]">No campaigns yet.</div>}
        {scope.length > 1 && <div className="text-[11px] text-[var(--muted)]">Showing outreach from {scope.length} campaigns together.</div>}
      </div>

      <div className="grid gap-5 lg:grid-cols-[360px_minmax(0,1fr)]">
        <div data-reveal className="card flex max-h-[720px] flex-col overflow-hidden">
          <div className="border-b border-[var(--line)] p-3">
            <div className="seg w-full">
              {TABS.map((t) => (
                <button key={t} className="flex-1 capitalize" data-active={tab === t} onClick={() => { setTab(t); setSelId(null); }}>{t === "draft" ? "Drafts" : t}{list && <span className="ml-1.5 text-[10px] tabular-nums opacity-60">{tabCount(t)}</span>}</button>
              ))}
            </div>
          </div>
          <div ref={listRef} className="flex-1 overflow-y-auto">
            {list && list.items.length === 0 && <Empty icon={<Inbox className="h-6 w-6" />} title={filtering ? "No messages match these filters" : "Nothing here"} sub={filtering ? "Try another campaign, status tab or search term." : "Open a lead and choose “Draft with Gemini”, or launch a campaign and let the agent write for you."} action={filtering ? <button className="btn btn-sm" onClick={() => { changeScope([]); setSearch(""); }}>Clear filters</button> : <Link href="/app/leads" className="btn btn-sm">Browse leads</Link>} />}
            {list?.items.map(({ message: m, lead, campaign }) => (
              <button key={m.id} data-item onClick={() => setSelId(m.id)} className={cn("block w-full border-b border-white/5 px-4 py-3.5 text-left transition hover:bg-white/[0.03]", selId === m.id && "bg-lime/[0.06]")}>
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-semibold">{lead.name ?? lead.domain}</span>
                  <span className="shrink-0 text-[11px] text-[var(--muted)]">{timeAgo(m.sentAt ?? m.createdAt)}</span>
                </div>
                <div className="mt-0.5 truncate text-[13px] text-white/80">{m.subject}</div>
                <div className="mt-2 flex items-center gap-2">
                  <span className={cn("chip py-0", m.status === "sent" ? "chip-lime" : m.status === "failed" ? "chip-coral" : "")}>{m.status}</span>
                  {m.author !== "template" && <span className="chip chip-violet py-0"><Sparkles className="h-3 w-3" /> AI</span>}
                  {m.auto && <span className="chip chip-amber py-0">auto</span>}
                  {m.step > 1 && <span className="chip py-0">follow-up</span>}
                  <span className="ml-auto flex min-w-0 items-center gap-1.5 truncate text-[10px] text-[var(--muted)]"><CampaignDot id={campaign.id} />{campaign.name}</span>
                </div>
              </button>
            ))}
          </div>
        </div>

        <div data-reveal ref={editor} className="card card-pad min-h-[520px]">
          {!selected ? (
            <Empty icon={<Send className="h-6 w-6" />} title="Select a message" sub="Choose a draft on the left to edit and send it." />
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-lg font-semibold">{selected.lead.name ?? selected.lead.domain}</div>
                  <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-[var(--muted)]"><CampaignDot id={selected.campaign.id} /> {selected.lead.domain} · {selected.campaign.name}{selected.message.step > 1 ? ` · follow-up #${selected.message.step - 1}` : ""} · written by {selected.message.author === "template" ? "template" : selected.message.author}</div>
                </div>
                <span className={cn("chip", selected.message.status === "sent" ? "chip-lime" : selected.message.status === "failed" ? "chip-coral" : "")}>{selected.message.status}{selected.message.sentAt && ` · ${timeAgo(selected.message.sentAt)}`}</span>
              </div>
              {selected.message.error && <div className="rounded-xl border border-coral/30 bg-coral/10 p-3 text-xs text-coral">{selected.message.error}</div>}
              <div>
                <label className="label">To</label>
                <input className="input" disabled={locked} value={form.toEmail} onChange={(e) => setForm({ ...form, toEmail: e.target.value })} />
              </div>
              <div>
                <label className="label">Subject</label>
                <input className="input" disabled={locked} value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} />
              </div>
              <div>
                <label className="label flex items-center justify-between">Message {typing && <span className="flex items-center gap-1.5 text-violet normal-case"><Sparkles className="h-3 w-3" /> writing…</span>}</label>
                <textarea className="input min-h-64" disabled={locked || typing} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
                {footer && (
                  <div className="mt-2 rounded-xl border border-dashed border-[var(--line-strong)] bg-black/20 p-3 text-xs leading-relaxed whitespace-pre-wrap text-[var(--muted)]">
                    <div className="mb-1 font-semibold tracking-wider text-white/40 uppercase">Appended automatically</div>
                    {footer}
                  </div>
                )}
              </div>
              {!locked && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button className="btn btn-primary" disabled={!!busy || typing || !list?.configured || capLeft <= 0} onClick={send}>
                    {busy === "send" ? <Spinner /> : <Send className="h-4 w-4" />} Send now
                  </button>
                  <button className="btn" disabled={!!busy || !dirty || typing} onClick={save}>{busy === "save" ? <Spinner /> : <Save className="h-4 w-4" />} Save</button>
                  <button className="btn btn-danger ml-auto" disabled={!!busy} onClick={remove}><Trash2 className="h-4 w-4" /> Delete</button>
                </div>
              )}
              {!locked && capLeft <= 0 && <div className="text-xs text-amber">Daily cap reached — raise it in Settings → Email delivery.</div>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
