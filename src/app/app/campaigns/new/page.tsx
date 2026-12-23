"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Sparkles, Wand2 } from "lucide-react";
import { PageHeader, Spinner, useToast } from "@/components/ui";
import { api, cn } from "@/lib/client";
import type { Preset } from "@/lib/presets";

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div>
      <label className="label">{label}</label>
      {children}
      {hint && <div className="mt-1.5 text-[11px] leading-snug text-[var(--muted)]">{hint}</div>}
    </div>
  );
}

export default function NewCampaign() {
  const router = useRouter();
  const toast = useToast();
  const [presets, setPresets] = useState<Preset[]>([]);
  const [picked, setPicked] = useState<string>("blank");
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({
    name: "",
    target: "",
    offer: "",
    approach: "",
    ctaUrl: "",
    regions: "",
    tone: "warm, concise, human — no hype, no buzzwords",
    analyzers: [] as string[],
    seedDomains: "",
    minFit: 60,
    followUpDays: 4,
    maxFollowUps: 1,
    dailyCap: 0,
    reviewFirst: false,
  });

  useEffect(() => {
    api<Preset[]>("/api/presets").then(setPresets).catch(() => {});
  }, []);

  const pick = (p: Preset) => {
    setPicked(p.id);
    setF((cur) => ({ ...cur, name: p.name, target: p.target, offer: p.offer, approach: p.approach, analyzers: p.analyzers, regions: p.regions ?? cur.regions }));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api<{ campaign: { id: number }; aiError: string | null }>("/api/campaigns", { method: "POST", json: f });
      toast(r.aiError ? "Campaign created with a basic playbook — add a Gemini key to get the AI version" : "Playbook ready — review it and launch", r.aiError ? "info" : "ok");
      router.push(`/app/campaigns/${r.campaign.id}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed", "err");
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader eyebrow="New campaign" title="Brief the agent" sub="Three things: who to reach, what you promote, and how to pitch it. Write it the way you'd brief a human marketer." />

      <div data-reveal className="mb-6 grid gap-3 md:grid-cols-4">
        {presets.map((p) => (
          <button key={p.id} type="button" onClick={() => pick(p)} className={cn("card p-4 text-left transition hover:border-white/25", picked === p.id && "border-lime/50 bg-lime/[0.05]")}>
            <div className="text-sm font-semibold">{p.label}</div>
            <div className="mt-1 text-xs leading-snug text-[var(--muted)]">{p.blurb}</div>
          </button>
        ))}
      </div>

      <form onSubmit={submit} data-reveal className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="card card-pad space-y-5">
          <Field label="1 · Who or what should the agent hunt for?" hint="Be concrete: type of business, size, niche, signals that make them a good fit.">
            <textarea className="input min-h-28" required value={f.target} onChange={(e) => setF({ ...f, target: e.target.value })} placeholder="e.g. Independent yoga and pilates studios in the UK with an online class booking page but no mobile app." />
          </Field>
          <Field label="2 · What are you promoting?" hint="Your product, service, app or offer — and the main benefit.">
            <textarea className="input min-h-28" required value={f.offer} onChange={(e) => setF({ ...f, offer: e.target.value })} placeholder="e.g. A white-label studio app with class booking, memberships and push notifications, from £99/month." />
          </Field>
          <Field label="3 · How should it be marketed?" hint="Angle, tone, call to action, things to avoid. Optional but powerful.">
            <textarea className="input min-h-24" value={f.approach} onChange={(e) => setF({ ...f, approach: e.target.value })} placeholder="e.g. Lead with something specific about their class schedule. Offer a free 15-minute demo. Never mention competitors." />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Link to include" hint="Landing page, app listing, booking link…"><input className="input" value={f.ctaUrl} onChange={(e) => setF({ ...f, ctaUrl: e.target.value })} placeholder="https://" /></Field>
            <Field label="Regions" hint="Comma separated. Leave blank for worldwide."><input className="input" value={f.regions} onChange={(e) => setF({ ...f, regions: e.target.value })} placeholder="UK, Ireland" /></Field>
          </div>
          <Field label="Campaign name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Auto-named from the target if blank" /></Field>
        </div>

        <div className="space-y-4">
          <div className="card card-pad space-y-4">
            <div className="flex items-center gap-2 text-sm font-semibold"><Wand2 className="h-4 w-4 text-violet" /> Agent settings</div>
            <Field label="Tone"><input className="input" value={f.tone} onChange={(e) => setF({ ...f, tone: e.target.value })} /></Field>
            <Field label={`Minimum fit to contact: ${f.minFit}`} hint="Leads scoring below this (AI-judged against your brief) are kept but never emailed.">
              <input type="range" min={30} max={90} step={5} value={f.minFit} onChange={(e) => setF({ ...f, minFit: Number(e.target.value) })} className="w-full accent-[#c8ff3e]" />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Follow up after (days)" hint="0 = never"><input className="input" type="number" min={0} max={30} value={f.followUpDays} onChange={(e) => setF({ ...f, followUpDays: Number(e.target.value) })} /></Field>
              <Field label="Max follow-ups"><input className="input" type="number" min={0} max={3} value={f.maxFollowUps} onChange={(e) => setF({ ...f, maxFollowUps: Number(e.target.value) })} /></Field>
            </div>
            <Field label="Autopilot emails per day" hint="0 = no limit. Useful when several campaigns share your daily cap."><input className="input" type="number" min={0} max={500} value={f.dailyCap} onChange={(e) => setF({ ...f, dailyCap: Number(e.target.value) })} /></Field>
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[var(--line)] bg-black/20 p-3 text-xs leading-relaxed text-[var(--muted)]">
              <input type="checkbox" className="mt-0.5 accent-[#c8ff3e]" checked={f.reviewFirst} onChange={(e) => setF({ ...f, reviewFirst: e.target.checked })} />
              <span><b className="text-white">Review drafts first.</b> The autopilot only writes drafts for this campaign, even if others send automatically.</span>
            </label>
            <Field label="Known sites to start with" hint="Optional. Domains or URLs, separated by spaces or commas.">
              <textarea className="input min-h-16 text-[13px]" value={f.seedDomains} onChange={(e) => setF({ ...f, seedDomains: e.target.value })} />
            </Field>
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[var(--line)] bg-black/20 p-3 text-xs leading-relaxed text-[var(--muted)]">
              <input type="checkbox" className="mt-0.5 accent-[#c8ff3e]" checked={f.analyzers.includes("shopify_stock")} onChange={(e) => setF({ ...f, analyzers: e.target.checked ? ["shopify_stock"] : [] })} />
              <span><b className="text-white">Shopify stock analyzer.</b> Only keep Shopify stores with sold-out items mixed in with in-stock ones, and mention it in the email.</span>
            </label>
          </div>
          <button className="btn btn-primary h-12 w-full" disabled={busy}>{busy ? <Spinner /> : <Sparkles className="h-4 w-4" />} {busy ? "Building the playbook…" : "Build playbook"}</button>
          <p className="text-center text-[11px] text-[var(--muted)]">Nothing is sent yet. You review the playbook, then launch.</p>
        </div>
      </form>
    </div>
  );
}
