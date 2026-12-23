"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Lock, Zap } from "lucide-react";
import { Spinner } from "@/components/ui";
import { api } from "@/lib/client";

export default function LoginPage() {
  const router = useRouter();
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ configured: boolean; authed: boolean }>("/api/auth")
      .then((r) => (r.authed ? router.replace("/app") : setConfigured(r.configured)))
      .catch(() => setConfigured(true));
  }, [router]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!configured && password !== confirm) return setError("Passwords don't match");
    setBusy(true);
    try {
      await api("/api/auth", { method: "POST", json: { action: configured ? "login" : "setup", password } });
      router.replace("/app");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      setBusy(false);
    }
  };

  return (
    <div className="relative grid min-h-screen place-items-center px-4">
      <div className="pointer-events-none fixed inset-0 -z-10">
        <div className="grid-bg absolute inset-0 opacity-70" />
        <div className="absolute -top-40 left-1/3 h-[420px] w-[520px] rounded-full bg-lime/[0.07] blur-[120px]" />
      </div>
      <form onSubmit={submit} className="card card-pad w-full max-w-sm space-y-5">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-lime text-ink-950"><Zap className="h-5 w-5" strokeWidth={3} /></span>
          <div>
            <div className="text-lg font-semibold tracking-tight">StockMix Agent</div>
            <div className="text-xs text-[var(--muted)]">{configured === false ? "Create your admin password" : "Sign in to your workspace"}</div>
          </div>
        </div>
        {configured === null ? (
          <div className="grid place-items-center py-10"><Spinner className="h-5 w-5 text-lime" /></div>
        ) : (
          <>
            <div>
              <label className="label">Password</label>
              <input className="input" type="password" autoFocus autoComplete={configured ? "current-password" : "new-password"} value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            {!configured && (
              <div>
                <label className="label">Confirm password</label>
                <input className="input" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
                <p className="mt-1.5 text-[11px] text-[var(--muted)]">At least 8 characters. This protects your API keys and sending. You can also set the ADMIN_PASSWORD environment variable.</p>
              </div>
            )}
            {error && <div className="rounded-xl border border-coral/30 bg-coral/10 p-3 text-xs text-coral">{error}</div>}
            <button className="btn btn-primary w-full" disabled={busy || !password}>{busy ? <Spinner /> : <Lock className="h-4 w-4" />} {configured ? "Sign in" : "Create password & enter"}</button>
          </>
        )}
      </form>
    </div>
  );
}
