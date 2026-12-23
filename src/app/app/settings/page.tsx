"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Ban, Bot, Check, KeyRound, Mail, PenLine, Search, ShieldCheck, Sparkles, Trash2 } from "lucide-react";
import { gsap, useGSAP } from "@/components/gsap";
import { AutopilotPanel } from "@/components/autopilot";
import { PageHeader, Spinner, useToast } from "@/components/ui";
import { api, cn, timeAgo, type ApiKey, type Suppressed } from "@/lib/client";

type S = {
  brevo: { apiKeyMasked: string; hasKey: boolean; senderName: string; senderEmail: string; replyTo: string; dailyCap: number; credits: number | null; creditsCheckedAt: string | null; verified: boolean; accountEmail: string | null; plan: string | null; senderActive: boolean | null };
  profile: { yourName: string; company: string; signature: string; optOutLine: string; model: string };
  warning?: string | null;
  search: { googleKeyMasked: string; googleCx: string };
};

const TABS = [
  { id: "pitch", label: "Sender identity", icon: PenLine },
  { id: "ai", label: "AI writing", icon: Sparkles },
  { id: "email", label: "Email delivery", icon: Mail },
  { id: "autopilot", label: "Autopilot", icon: Bot },
  { id: "search", label: "Discovery", icon: Search },
  { id: "compliance", label: "Compliance", icon: ShieldCheck },
] as const;

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div>
      <label className="label">{label}</label>
      {children}
      {hint && <div className="mt-1.5 text-[11px] leading-snug text-[var(--muted)]">{hint}</div>}
    </div>
  );
}

export default function SettingsPage() {
  const toast = useToast();
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("pitch");
  const [s, setS] = useState<S | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [braKey, setBraKey] = useState("");
  const [gKey, setGKey] = useState("");
  const [keysText, setKeysText] = useState("");
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [envFallback, setEnvFallback] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const [sup, setSup] = useState<Suppressed[]>([]);
  const [supText, setSupText] = useState("");
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get("tab");
    if (wanted && TABS.some((t) => t.id === wanted)) setTab(wanted as (typeof TABS)[number]["id"]);
    api<S>("/api/settings").then(setS).catch(() => {});
    api<{ keys: ApiKey[]; envFallback: boolean }>("/api/settings/keys").then((r) => { setKeys(r.keys); setEnvFallback(r.envFallback); }).catch(() => {});
    api<Suppressed[]>("/api/suppression").then(setSup).catch(() => {});
  }, []);

  useGSAP(
    () => {
      gsap.fromTo("[data-pane] > *", { y: 20, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5, stagger: 0.06, ease: "power3.out", clearProps: "transform,opacity" });
    },
    { dependencies: [tab, !!s], scope: panel },
  );

  const run = async (name: string, fn: () => Promise<void>) => {
    setBusy(name);
    try {
      await fn();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed", "err");
    } finally {
      setBusy(null);
    }
  };

  const save = (name: string, body: object, msg = "Saved") =>
    run(name, async () => {
      const next = await api<S>("/api/settings", { method: "PUT", json: body });
      setS(next);
      toast(msg);
      if (next.warning) toast(next.warning, "err");
    });

  if (!s) return <div className="grid place-items-center py-40"><Spinner className="h-6 w-6 text-lime" /></div>;
  const upd = <K extends "brevo" | "profile" | "search">(k: K, patch: Partial<S[K]>) => setS({ ...s, [k]: { ...s[k], ...patch } });

  return (
    <div>
      <PageHeader eyebrow="Configuration" title="Settings" sub="Credentials are stored in your database, masked in the UI, and never sent back to the browser." />

      <div className="grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
        <div data-reveal className="flex gap-1 overflow-x-auto lg:flex-col">
          {TABS.map((t) => (
            <button key={t.id} onClick={() => setTab(t.id)} className={cn("flex shrink-0 items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-sm font-medium transition", tab === t.id ? "bg-white/10 text-white" : "text-[var(--muted)] hover:text-white")}>
              <t.icon className={cn("h-4 w-4", tab === t.id && "text-lime")} /> {t.label}
            </button>
          ))}
        </div>

        <div ref={panel} data-reveal className="card card-pad">
          {tab === "pitch" && (
            <div data-pane className="space-y-5">
              <div><h2 className="text-lg font-semibold">Sender identity</h2><p className="text-sm text-[var(--muted)]">Who emails come from. What to promote, who to target and how is set per campaign.</p></div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Your name"><input className="input" value={s.profile.yourName} onChange={(e) => upd("profile", { yourName: e.target.value })} /></Field>
                <Field label="Company"><input className="input" value={s.profile.company} onChange={(e) => upd("profile", { company: e.target.value })} /></Field>
              </div>
              <Field label="Signature" hint="Appended to every email. Leave blank to use name · company."><textarea className="input min-h-20" value={s.profile.signature} onChange={(e) => upd("profile", { signature: e.target.value })} /></Field>
              <Field label="Opt-out line" hint="Appended to every email. Keep a clear way to opt out."><input className="input" value={s.profile.optOutLine} onChange={(e) => upd("profile", { optOutLine: e.target.value })} /></Field>
              <button className="btn btn-primary" disabled={!!busy} onClick={() => save("profile", { profile: s.profile })}>{busy === "profile" ? <Spinner /> : <Check className="h-4 w-4" />} Save identity</button>
            </div>
          )}

          {tab === "ai" && (
            <div data-pane className="space-y-5">
              <div><h2 className="text-lg font-semibold">AI writing · Gemini</h2><p className="text-sm text-[var(--muted)]">Free: create keys at aistudio.google.com/apikey (no card needed). New keys start with <code className="rounded bg-white/10 px-1">AQ.</code>; older <code className="rounded bg-white/10 px-1">AIza…</code> keys still work while Google supports them. Paste one or more, one per line (optionally <code className="rounded bg-white/10 px-1">Label | key</code>). Keys are checked against Google before saving. Generation rotates through your keys and several free models, and rests a key automatically when it hits the free rate limit — more keys = more emails per day.</p></div>
              <Field label="API keys">
                <textarea className="input min-h-28 font-mono text-[13px]" placeholder={"Personal | AQ.Ab…\nTeam | AQ.Ab…   (legacy AIza… keys also accepted)"} value={keysText} onChange={(e) => setKeysText(e.target.value)} />
              </Field>
              <div className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
                <Field label="Model">
                  <input className="input" list="models" value={s.profile.model} onChange={(e) => upd("profile", { model: e.target.value })} />
                  <datalist id="models">{models.map((m) => <option key={m} value={m} />)}</datalist>
                </Field>
                <button className="btn" disabled={!!busy || !keysText.trim()} onClick={() => run("models", async () => { const r = await api<{ models: string[] }>("/api/settings/keys", { method: "POST", json: { action: "models", keys: keysText } }); setModels(r.models); toast(`${r.models.length} models available`); })}>{busy === "models" ? <Spinner /> : null} Load models</button>
              </div>
              <div className="flex flex-wrap gap-2">
                <button className="btn btn-violet" disabled={!!busy || !keysText.trim()} onClick={() => run("addkeys", async () => {
                  await api("/api/settings", { method: "PUT", json: { profile: { model: s.profile.model } } });
                  const r = await api<{ added: number; rejected: { label: string; error: string }[]; notes?: string[]; keys: ApiKey[] }>("/api/settings/keys", { method: "POST", json: { keys: keysText, model: s.profile.model } });
                  setKeys(r.keys);
                  if (r.added) toast(`${r.added} key${r.added > 1 ? "s" : ""} verified & added`);
                  r.notes?.forEach((x) => toast(x));
                  r.rejected.forEach((x) => toast(`${x.label}: ${x.error}`, "err"));
                  setKeysText(r.rejected.length ? keysText : "");
                })}>{busy === "addkeys" ? <Spinner /> : <KeyRound className="h-4 w-4" />} Verify &amp; add keys</button>
                <button className="btn" disabled={!!busy || !keys.length} onClick={() => run("test", async () => { const r = await api<{ total: number; passed: number; keys: ApiKey[] }>("/api/settings/keys/test", { method: "POST" }); setKeys(r.keys); toast(`${r.passed}/${r.total} keys passed`, r.passed ? "ok" : "err"); })}>{busy === "test" ? <Spinner /> : null} Test connection</button>
                <button className="btn" disabled={!!busy} onClick={() => save("model", { profile: { model: s.profile.model } }, "Model saved")}>Save model</button>
              </div>
              {envFallback && <div className="chip chip-lime">GEMINI_API_KEY environment variable detected (used as fallback)</div>}
              <div className="space-y-2">
                {keys.length === 0 && <div className="rounded-xl border border-dashed border-[var(--line-strong)] p-5 text-center text-sm text-[var(--muted)]">No keys saved yet — drafts will use the built-in template.</div>}
                {keys.map((k) => (
                  <div key={k.id} className="flex items-center gap-3 rounded-xl border border-[var(--line)] bg-black/25 px-4 py-3">
                    <KeyRound className="h-4 w-4 text-violet" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-sm font-medium">{k.label}<span className="font-mono text-xs text-[var(--muted)]">{k.masked}</span></div>
                      <div className="truncate text-[11px] text-[var(--muted)]">{k.uses} uses · last {timeAgo(k.lastUsedAt)}{k.lastError && ` · ${k.lastError}`}{k.status === "cooldown" && k.cooldownUntil && ` · cooldown until ${new Date(k.cooldownUntil).toLocaleTimeString()}`}</div>
                    </div>
                    <span className={cn("chip", k.status === "active" ? "chip-lime" : k.status === "cooldown" ? "chip-amber" : "chip-coral")}>{k.status}</span>
                    <button className="text-[var(--muted)] hover:text-coral" onClick={() => run("delkey", async () => { await api(`/api/settings/keys/${k.id}`, { method: "DELETE" }); setKeys((x) => x.filter((y) => y.id !== k.id)); })}><Trash2 className="h-4 w-4" /></button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === "email" && (
            <div data-pane className="space-y-5">
              <div><h2 className="text-lg font-semibold">Email delivery · Brevo</h2><p className="text-sm text-[var(--muted)]">Brevo's free plan allows 300 emails a day. Create an <b>API v3</b> key (<code className="rounded bg-white/10 px-1">xkeysib-…</code>) under SMTP &amp; API → API Keys, and verify your sender address under Senders &amp; Domains. SMTP passwords won't work.</p></div>
              <Field label="Brevo API key" hint={s.brevo.hasKey ? `Saved: ${s.brevo.apiKeyMasked}. Paste a new one to replace it.` : undefined}>
                <input className="input font-mono" type="password" autoComplete="off" placeholder={s.brevo.hasKey ? s.brevo.apiKeyMasked : "xkeysib-…"} value={braKey} onChange={(e) => setBraKey(e.target.value)} />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Sender name"><input className="input" value={s.brevo.senderName} onChange={(e) => upd("brevo", { senderName: e.target.value })} /></Field>
                <Field label="Verified sender email"><input className="input" type="email" value={s.brevo.senderEmail} onChange={(e) => upd("brevo", { senderEmail: e.target.value })} /></Field>
                <Field label="Reply-to (monitored)"><input className="input" type="email" value={s.brevo.replyTo} onChange={(e) => upd("brevo", { replyTo: e.target.value })} /></Field>
                <Field label="Daily send cap" hint="App-side guardrail, resets at local midnight."><input className="input" type="number" min={1} max={300} value={s.brevo.dailyCap} onChange={(e) => upd("brevo", { dailyCap: Number(e.target.value) })} /></Field>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button className="btn btn-primary" disabled={!!busy} onClick={() => run("brevo", async () => {
                  const next = await api<S>("/api/settings", { method: "PUT", json: { brevo: { ...s.brevo, apiKey: braKey } } });
                  setS(next); setBraKey(""); toast("Email settings saved");
                  if (next.warning) toast(next.warning, "err"); else if (next.brevo.verified) toast("Brevo connection verified");
                })}>{busy === "brevo" ? <Spinner /> : <Check className="h-4 w-4" />} Save</button>
                <button className="btn" disabled={!!busy || !s.brevo.hasKey} onClick={() => run("verify", async () => {
                  const r = await api<{ warning?: string | null }>("/api/settings/brevo", { method: "POST" });
                  setS(await api<S>("/api/settings")); toast("Connected to Brevo");
                  if (r.warning) toast(r.warning, "err");
                })}>{busy === "verify" ? <Spinner /> : <ShieldCheck className="h-4 w-4" />} Verify connection</button>
                {s.brevo.verified && <span className="chip chip-lime">verified · {s.brevo.accountEmail} · {s.brevo.plan ?? "plan n/a"} · {timeAgo(s.brevo.creditsCheckedAt)}</span>}
                {s.brevo.verified && s.brevo.senderActive === false && <span className="chip chip-amber">sender not verified in Brevo yet</span>}
                {s.brevo.verified && s.brevo.senderActive === true && <span className="chip chip-lime">sender verified</span>}
              </div>

            </div>
          )}

          {tab === "autopilot" && <AutopilotPanel />}

          {tab === "search" && (
            <div data-pane className="space-y-5">
              <div><h2 className="text-lg font-semibold">Discovery · free web search</h2><p className="text-sm text-[var(--muted)]">Lead discovery works out of the box with <b className="text-white">no API key and no cost</b>: it searches Bing and DuckDuckGo for Shopify storefronts in your niches and verifies each one by reading its public product feed. The settings below are an <b>optional</b> extra — Google Custom Search gives 100 free queries a day if you already have a key. You can also set <code className="rounded bg-white/10 px-1">GOOGLE_CSE_API_KEY</code> and <code className="rounded bg-white/10 px-1">GOOGLE_CSE_CX</code> as environment variables.</p></div>
              <Field label="API key" hint={s.search.googleKeyMasked ? `Saved: ${s.search.googleKeyMasked}` : undefined}><input className="input font-mono" type="password" autoComplete="off" value={gKey} onChange={(e) => setGKey(e.target.value)} placeholder={s.search.googleKeyMasked || "AIza… or AQ.…"} /></Field>
              <Field label="Search engine ID (cx)"><input className="input font-mono" value={s.search.googleCx} onChange={(e) => upd("search", { googleCx: e.target.value })} /></Field>
              <button className="btn btn-primary" disabled={!!busy} onClick={() => save("search", { search: { googleKey: gKey, googleCx: s.search.googleCx } }, "Search settings saved").then(() => setGKey(""))}>{busy === "search" ? <Spinner /> : <Check className="h-4 w-4" />} Save</button>
            </div>
          )}

          {tab === "compliance" && (
            <div data-pane className="space-y-5">
              <div><h2 className="text-lg font-semibold">Deliverability &amp; opt-outs</h2><p className="text-sm text-[var(--muted)]">Addresses here are blocked from both manual and automatic sends. Successful sends are also de-duplicated by recipient.</p></div>
              <div className="rounded-2xl border border-[var(--line)] bg-black/20 p-4 text-xs leading-relaxed text-[var(--muted)]">
                <b className="text-white">Before you send:</b> use a real sender on a domain you control, publish Brevo&apos;s SPF &amp; DKIM records, set up aligned DMARC, keep volume modest and relevant, and honour opt-outs promptly. Follow the laws and provider terms that apply to you and your recipients. No setting here can guarantee inbox placement.
              </div>
              <Field label="Add addresses to do-not-contact">
                <div className="flex gap-2">
                  <input className="input" placeholder="owner@store.com, another@shop.co" value={supText} onChange={(e) => setSupText(e.target.value)} />
                  <button className="btn btn-primary" disabled={!!busy || !supText.trim()} onClick={() => run("sup", async () => { setSup(await api<Suppressed[]>("/api/suppression", { method: "POST", json: { emails: supText } })); setSupText(""); toast("Added to do-not-contact"); })}><Ban className="h-4 w-4" /> Block</button>
                </div>
              </Field>
              <div className="space-y-2">
                {sup.length === 0 && <div className="rounded-xl border border-dashed border-[var(--line-strong)] p-5 text-center text-sm text-[var(--muted)]">Your do-not-contact list is empty.</div>}
                {sup.map((x) => (
                  <div key={x.id} className="flex items-center justify-between rounded-xl border border-[var(--line)] bg-black/25 px-4 py-2.5 text-sm">
                    <div><div>{x.email}</div><div className="text-[11px] text-[var(--muted)]">{x.reason} · {timeAgo(x.createdAt)}</div></div>
                    <button className="text-[var(--muted)] hover:text-coral" onClick={() => run("unsup", async () => { await api(`/api/suppression?id=${x.id}`, { method: "DELETE" }); setSup((l) => l.filter((y) => y.id !== x.id)); })}><Trash2 className="h-4 w-4" /></button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
