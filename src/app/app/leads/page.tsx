"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Copy, Download, ExternalLink, Mail, Phone, RefreshCw, Search, Sparkles, Table2, Trash2, X, Ban } from "lucide-react";
import { gsap, useGSAP } from "@/components/gsap";
import { Empty, MixBar, PageHeader, ScoreRing, Spinner, useStagger, useToast } from "@/components/ui";
import { api, cn, PIPELINE, timeAgo, type Lead, type Campaign } from "@/lib/client";

type ListRes = { items: Lead[]; total: number; page: number; pages: number };

const FILTERS = [
  { id: "all", label: "All" },
  { id: "qualified", label: "Qualified" },
  { id: "hot", label: "Hot" },
  { id: "email", label: "Has email" },
  { id: "failed", label: "Unscanned" },
];

function Drawer({ lead, onClose, onChange, onDeleted }: { lead: Lead; onClose: () => void; onChange: (s: Lead) => void; onDeleted: () => void }) {
  const toast = useToast();
  const router = useRouter();
  const panel = useRef<HTMLDivElement>(null);
  const veil = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState(lead.notes ?? "");
  const [copied, setCopied] = useState<string | null>(null);

  useGSAP(
    () => {
      gsap.fromTo(veil.current, { opacity: 0 }, { opacity: 1, duration: 0.3 });
      gsap.fromTo(panel.current, { xPercent: 100 }, { xPercent: 0, duration: 0.6, ease: "power4.out" });
      gsap.fromTo("[data-d]", { y: 20, opacity: 0 }, { y: 0, opacity: 1, duration: 0.6, stagger: 0.05, delay: 0.2, ease: "power3.out" });
    },
    { scope: panel, dependencies: [lead.id] },
  );

  const close = () => {
    gsap.to(panel.current, { xPercent: 100, duration: 0.4, ease: "power3.in" });
    gsap.to(veil.current, { opacity: 0, duration: 0.4, onComplete: onClose });
  };

  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  });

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

  const setPipeline = (p: string) =>
    run("pipe", async () => onChange(await api<Lead>(`/api/leads/${lead.id}`, { method: "PATCH", json: { pipeline: p } })));

  const draft = (useAi: boolean) =>
    run(useAi ? "ai" : "tpl", async () => {
      const r = await api<{ message: { id: number }; aiError: string | null }>(`/api/leads/${lead.id}/draft`, { method: "POST", json: { useAi } });
      toast(r.aiError ? `Draft created from template (AI unavailable: ${r.aiError})` : "Draft created", r.aiError ? "info" : "ok");
      router.push(`/app/outreach?m=${r.message.id}`);
    });

  const copy = (v: string) => {
    navigator.clipboard?.writeText(v);
    setCopied(v);
    setTimeout(() => setCopied(null), 1200);
  };

  const stock = lead.signals.stock;
  const samples = stock?.samples ?? [];
  const sold = samples.filter((p) => !p.available);
  const avail = samples.filter((p) => p.available);

  return (
    <div className="fixed inset-0 z-[90]">
      <div ref={veil} onClick={close} className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
      <div ref={panel} className="absolute inset-y-0 right-0 flex w-full max-w-[560px] flex-col border-l border-[var(--line-strong)] bg-ink-900 shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-[var(--line)] p-6">
          <div data-d className="flex min-w-0 items-center gap-4">
            <ScoreRing score={lead.leadScore} size={54} />
            <div className="min-w-0">
              <div className="truncate text-xl font-semibold tracking-tight">{lead.name ?? lead.domain}</div>
              <a href={lead.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-sm text-[var(--muted)] hover:text-lime">
                {lead.domain} <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>
          <button className="btn btn-icon btn-sm" onClick={close} aria-label="Close"><X className="h-4 w-4" /></button>
        </div>

        <div className="flex-1 space-y-7 overflow-y-auto p-6">
          {lead.description && <p data-d className="text-sm leading-relaxed text-[var(--muted)]">{lead.description}</p>}

          <div data-d className="rounded-2xl border border-[var(--line)] bg-black/25 p-4">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-semibold tracking-widest text-[var(--muted)] uppercase">AI fit · {lead.campaignName ?? "campaign"}</span>
              <span className={cn("chip py-0", lead.qualified ? "chip-lime" : "")}>{lead.qualified ? "qualified" : "below threshold"}</span>
            </div>
            <div className="text-sm leading-relaxed">{lead.fitReason ?? "No assessment yet."}</div>
            {lead.summary && <div className="mt-2 text-[13px] leading-relaxed text-[var(--muted)]">{lead.summary}</div>}
            {lead.hooks.length > 0 && (
              <ul className="mt-3 space-y-1.5 text-[13px]">
                {lead.hooks.map((h) => <li key={h} className="flex gap-2"><Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-violet" />{h}</li>)}
              </ul>
            )}
            <div className="mt-2 text-[11px] text-[var(--muted)]">scanned {timeAgo(lead.lastScannedAt)}</div>
          </div>

          {stock?.isShopify && (
            <div data-d>
              <div className="mb-3 grid grid-cols-3 gap-3">
                {[
                  { l: "Products", v: stock.total, c: "" },
                  { l: "Sold out", v: stock.soldOut, c: "text-coral" },
                  { l: "Available", v: stock.available, c: "text-lime" },
                ].map((x) => (
                  <div key={x.l} className="rounded-2xl border border-[var(--line)] bg-black/25 p-4">
                    <div className={cn("text-2xl font-semibold tabular-nums", x.c)}>{x.v}</div>
                    <div className="text-[11px] tracking-widest text-[var(--muted)] uppercase">{x.l}</div>
                  </div>
                ))}
              </div>
              <MixBar soldPct={stock.soldOutPct} className="h-2.5" />
              <div className="mt-2 text-xs text-[var(--muted)]">{stock.soldOutPct}% of the catalog is sold out</div>
            </div>
          )}

          <div data-d>
            <div className="label">Pipeline</div>
            <div className="flex flex-wrap gap-2">
              {PIPELINE.map((p) => (
                <button key={p.id} onClick={() => setPipeline(p.id)} className={cn("chip cursor-pointer transition", lead.pipeline === p.id ? "chip-lime" : "hover:border-white/30")}>{p.label}</button>
              ))}
            </div>
          </div>

          <div data-d>
            <div className="label">Public contact details</div>
            <div className="space-y-2">
              {lead.emails.length === 0 && lead.phones.length === 0 && <div className="rounded-xl border border-dashed border-[var(--line-strong)] p-4 text-sm text-[var(--muted)]">No public contact details found.</div>}
              {lead.emails.map((e) => (
                <div key={e} className="flex items-center gap-3 rounded-xl border border-[var(--line)] bg-black/25 px-3.5 py-2.5 text-sm">
                  <Mail className="h-4 w-4 text-lime" />
                  <span className="flex-1 truncate">{e}</span>
                  <button className="text-[var(--muted)] hover:text-white" onClick={() => copy(e)} aria-label="Copy">{copied === e ? <Check className="h-4 w-4 text-lime" /> : <Copy className="h-4 w-4" />}</button>
                  <button
                    className="text-[var(--muted)] hover:text-coral"
                    title="Add to do-not-contact list"
                    onClick={() => run("sup", async () => { await api("/api/suppression", { method: "POST", json: { emails: e, reason: "Added from lead" } }); toast(`${e} added to do-not-contact`); })}
                  ><Ban className="h-4 w-4" /></button>
                </div>
              ))}
              {lead.phones.map((p) => (
                <div key={p} className="flex items-center gap-3 rounded-xl border border-[var(--line)] bg-black/25 px-3.5 py-2.5 text-sm"><Phone className="h-4 w-4 text-sky" /> {p}</div>
              ))}
              {Object.keys(lead.socials).length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {Object.entries(lead.socials).map(([k, v]) => (
                    <a key={k} href={v} target="_blank" rel="noreferrer" className="chip hover:border-white/30 hover:text-white">{k} <ExternalLink className="h-3 w-3" /></a>
                  ))}
                </div>
              )}
            </div>
          </div>

          {samples.length > 0 && (
            <div data-d>
              <div className="label">Catalog samples</div>
              <div className="grid grid-cols-3 gap-3">
                {[...sold, ...avail].slice(0, 6).map((p) => (
                  <a key={p.handle + p.title} href={`${lead.url}/products/${p.handle}`} target="_blank" rel="noreferrer" className="group relative block overflow-hidden rounded-xl border border-[var(--line)] bg-black/30">
                    <div className="aspect-square bg-ink-700">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {p.image && <img src={p.image} alt={p.title} loading="lazy" className={cn("h-full w-full object-cover transition duration-500 group-hover:scale-105", !p.available && "opacity-50 grayscale")} />}
                    </div>
                    {!p.available && <span className="absolute top-1.5 left-1.5 rounded bg-coral px-1.5 py-0.5 text-[9px] font-black tracking-wider">SOLD OUT</span>}
                    <div className="p-2">
                      <div className="truncate text-[11px]">{p.title}</div>
                      {p.price && <div className="text-[11px] text-[var(--muted)]">{p.price}</div>}
                    </div>
                  </a>
                ))}
              </div>
            </div>
          )}

          <div data-d>
            <div className="label">Private notes</div>
            <textarea
              className="input min-h-24"
              value={notes}
              placeholder="Context, who you spoke to, follow-up ideas…"
              onChange={(e) => setNotes(e.target.value)}
              onBlur={() => notes !== (lead.notes ?? "") && api<Lead>(`/api/leads/${lead.id}`, { method: "PATCH", json: { notes } }).then(onChange).catch(() => {})}
            />
          </div>
          {lead.error && <div className="rounded-xl border border-coral/30 bg-coral/10 p-3 text-xs text-coral">{lead.error}</div>}
        </div>

        <div className="grid gap-2 border-t border-[var(--line)] p-4 sm:grid-cols-[1fr_auto_auto_auto]">
          <button className="btn btn-violet" disabled={!lead.emails.length || !!busy} onClick={() => draft(true)}>
            {busy === "ai" ? <Spinner /> : <Sparkles className="h-4 w-4" />} Draft with Gemini
          </button>
          <button className="btn" disabled={!lead.emails.length || !!busy} onClick={() => draft(false)} title="Template draft"><Mail className="h-4 w-4" /></button>
          <button className="btn" disabled={!!busy} title="Rescan" onClick={() => run("scan", async () => { onChange(await api<Lead>(`/api/leads/${lead.id}/rescan`, { method: "POST" })); toast("Rescanned"); })}>
            {busy === "scan" ? <Spinner /> : <RefreshCw className="h-4 w-4" />}
          </button>
          <button className="btn btn-danger" disabled={!!busy} title="Delete" onClick={() => confirm(`Delete ${lead.domain}?`) && run("del", async () => { await api(`/api/leads/${lead.id}`, { method: "DELETE" }); toast("Lead deleted"); onDeleted(); })}>
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

export default function Leads() {
  const toast = useToast();
  const [q, setQ] = useState("");
  const [dq, setDq] = useState("");
  const [filter, setFilter] = useState("all");
  const [pipeline, setPipeline] = useState("all");
  const [campaign, setCampaign] = useState("all");
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [sort, setSort] = useState("score");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ListRes | null>(null);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState<Lead | null>(null);
  const tbody = useRef<HTMLTableSectionElement>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setDq(q);
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  const qs = useCallback(
    () => new URLSearchParams({ q: dq, filter, pipeline, campaign: campaign === "all" ? "" : campaign, sort, page: String(page), pageSize: "15" }),
    [dq, filter, pipeline, campaign, sort, page],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api<ListRes>(`/api/leads?${qs()}`));
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to load", "err");
    } finally {
      setLoading(false);
    }
  }, [qs, toast]);

  useEffect(() => {
    load();
  }, [load]);

  // deep-links: ?open=id and ?filter=mixed
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    api<Campaign[]>("/api/campaigns").then(setCampaigns).catch(() => {});
    const cq = sp.get("campaign");
    if (cq) setCampaign(cq);
    const sq = sp.get("q");
    if (sq) setQ(sq);
    const f = sp.get("filter");
    if (f && FILTERS.some((x) => x.id === f)) setFilter(f);
    const id = sp.get("open");
    if (id) api<{ lead: Lead }>(`/api/leads/${id}`).then((r) => setOpen(r.lead)).catch(() => {});
  }, []);

  useStagger(tbody, data?.items.map((i) => i.id).join(","), "tr");

  const patchLocal = (s: Lead) => {
    setOpen(s);
    setData((d) => (d ? { ...d, items: d.items.map((i) => (i.id === s.id ? s : i)) } : d));
  };

  return (
    <div>
      <PageHeader
        eyebrow="Pipeline"
        title="Leads"
        sub="Every site the agent has scanned, ranked by lead score. Click a row for the AI assessment, contacts and outreach actions."
        actions={
          <>
            <a className="btn" href={`/api/leads/export?${qs()}&format=csv`}><Download className="h-4 w-4" /> CSV</a>
            <a className="btn" href={`/api/leads/export?${qs()}&format=json`}><Download className="h-4 w-4" /> JSON</a>
          </>
        }
      />

      <div data-reveal className="card mb-4 flex flex-wrap items-center gap-3 p-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[var(--muted)]" />
          <input className="input pl-10" placeholder="Search leads, domains, categories…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="seg">
          {FILTERS.map((f) => (
            <button key={f.id} data-active={filter === f.id} onClick={() => { setFilter(f.id); setPage(1); }}>{f.label}</button>
          ))}
        </div>
        <select className="input w-auto" value={pipeline} onChange={(e) => { setPipeline(e.target.value); setPage(1); }}>
          <option value="all">Any stage</option>
          {PIPELINE.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
        <select className="input w-auto" value={campaign} onChange={(e) => { setCampaign(e.target.value); setPage(1); }}>
          <option value="all">All campaigns</option>
          {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select className="input w-auto" value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="score">Best score</option>
          <option value="fit">Best AI fit</option>
          <option value="recent">Newest</option>
          <option value="name">A → Z</option>
        </select>
      </div>

      <div data-reveal className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="tbl min-w-[860px]">
            <thead>
              <tr>
                <th>Lead</th>
                <th>Fit</th>
                <th>Contact</th>
                <th>Stage</th>
                <th className="text-right">Score</th>
              </tr>
            </thead>
            <tbody ref={tbody}>
              {data?.items.map((s) => (
                <tr key={s.id} onClick={() => setOpen(s)}>
                  <td>
                    <div className="font-medium">{s.name ?? s.domain}</div>
                    <div className="text-xs text-[var(--muted)]">{s.domain}{s.campaignName && ` · ${s.campaignName}`}</div>
                  </td>
                  <td className="w-[260px]">
                    {s.status === "scanned" ? (
                      <>
                        <div className="mb-1 flex items-center justify-between text-xs">
                          <span className="truncate pr-2 text-[var(--muted)]">{s.fitReason ?? "—"}</span>
                          {s.qualified ? <span className="chip chip-lime py-0">MATCH</span> : <span className="text-[var(--muted)]">{s.fit}</span>}
                        </div>
                        {s.signals.stock?.isMixed && <MixBar soldPct={s.signals.stock.soldOutPct} animate={false} className="h-1.5" />}
                      </>
                    ) : (
                      <span className="chip chip-amber">{s.status}</span>
                    )}
                  </td>
                  <td>
                    {s.emails[0] ? <span className="flex max-w-[210px] items-center gap-1.5 truncate text-[13px]"><Mail className="h-3.5 w-3.5 shrink-0 text-lime" />{s.emails[0]}</span> : <span className="text-xs text-[var(--muted)]">—</span>}
                  </td>
                  <td><span className={cn("chip", PIPELINE.find((p) => p.id === s.pipeline)?.chip)}>{PIPELINE.find((p) => p.id === s.pipeline)?.label}</span></td>
                  <td><div className="flex justify-end"><ScoreRing score={s.leadScore} size={38} /></div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {loading && !data && <div className="grid place-items-center py-20"><Spinner className="h-6 w-6 text-lime" /></div>}
        {data && data.items.length === 0 && (
          <Empty icon={<Table2 className="h-6 w-6" />} title="No leads match" sub="Adjust your filters, or run a hunt from a campaign to discover more leads." />
        )}
        {data && data.total > 0 && (
          <div className="flex items-center justify-between border-t border-[var(--line)] px-4 py-3 text-xs text-[var(--muted)]">
            <span>{data.total.toLocaleString()} leads · page {data.page} of {data.pages}</span>
            <div className="flex gap-2">
              <button className="btn btn-sm btn-icon" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft className="h-4 w-4" /></button>
              <button className="btn btn-sm btn-icon" disabled={page >= data.pages} onClick={() => setPage(page + 1)}><ChevronRight className="h-4 w-4" /></button>
            </div>
          </div>
        )}
      </div>

      {open && <Drawer lead={open} onClose={() => setOpen(null)} onChange={patchLocal} onDeleted={() => { setOpen(null); load(); }} />}
    </div>
  );
}
