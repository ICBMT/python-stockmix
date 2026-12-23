"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { LayoutDashboard, LogOut, Mail, Megaphone, Settings, Table2, Zap } from "lucide-react";
import { gsap, useGSAP } from "./gsap";
import { api, cn, type Job } from "@/lib/client";

const NAV = [
  { href: "/app", label: "Overview", icon: LayoutDashboard },
  { href: "/app/campaigns", label: "Campaigns", icon: Megaphone },
  { href: "/app/leads", label: "Leads", icon: Table2 },
  { href: "/app/outreach", label: "Outreach", icon: Mail },
  { href: "/app/settings", label: "Settings", icon: Settings },
];

export default function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const logout = async () => {
    await api("/api/auth", { method: "POST", json: { action: "logout" } }).catch(() => {});
    router.replace("/login");
  };
  const navRef = useRef<HTMLElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const pillRef = useRef<HTMLDivElement>(null);
  const [running, setRunning] = useState<(Job & { campaignName?: string | null })[]>([]);

  const activeIdx = Math.max(
    0,
    NAV.findIndex((n) => (n.href === "/app" ? pathname === "/app" : pathname.startsWith(n.href))),
  );

  // sidebar entrance
  useGSAP(
    () => {
      gsap.from("[data-side-item]", { x: -24, opacity: 0, duration: 0.7, stagger: 0.06, ease: "power3.out", delay: 0.1 });
      gsap.from("[data-side]", { opacity: 0, duration: 0.6 });
    },
    { scope: navRef },
  );

  // sliding pill
  useGSAP(
    () => {
      const links = navRef.current?.querySelectorAll<HTMLElement>("[data-link]");
      const el = links?.[activeIdx];
      if (!el || !pillRef.current) return;
      gsap.to(pillRef.current, { y: el.offsetTop, height: el.offsetHeight, opacity: 1, duration: 0.55, ease: "power4.out" });
    },
    { dependencies: [activeIdx], scope: navRef },
  );

  // page transition
  useGSAP(
    () => {
      const els = mainRef.current?.querySelectorAll("[data-reveal]");
      if (!els?.length) return;
      gsap.fromTo(els, { y: 26, opacity: 0 }, { y: 0, opacity: 1, duration: 0.7, stagger: 0.08, ease: "power3.out", clearProps: "transform,opacity" });
    },
    { dependencies: [pathname], scope: mainRef },
  );

  // running job indicator
  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const jobs = await api<(Job & { campaignName?: string | null })[]>("/api/jobs?active=1");
        if (alive) setRunning(jobs);
      } catch {
        /* ignore */
      }
    };
    poll();
    const id = setInterval(poll, 4000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  return (
    <div className="relative min-h-screen">
      <div className="pointer-events-none fixed inset-0 -z-10">
        <div className="grid-bg absolute inset-0 opacity-70" />
        <div className="absolute -top-40 left-1/3 h-[420px] w-[520px] rounded-full bg-lime/[0.07] blur-[120px]" />
        <div className="absolute right-0 bottom-0 h-[420px] w-[520px] rounded-full bg-coral/[0.07] blur-[130px]" />
      </div>

      {/* desktop sidebar */}
      <aside data-side className="fixed inset-y-0 left-0 z-40 hidden w-[248px] flex-col border-r border-[var(--line)] bg-ink-900/60 p-4 backdrop-blur-xl lg:flex">
        <Link href="/" className="mb-8 flex items-center gap-2.5 px-2 pt-2 text-lg font-semibold tracking-tight">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-lime text-ink-950"><Zap className="h-4 w-4" strokeWidth={3} /></span>
          StockMix
          <span className="chip ml-auto">agent</span>
        </Link>
        <nav ref={navRef} className="relative flex flex-col gap-1">
          <div ref={pillRef} className="pointer-events-none absolute inset-x-0 top-0 rounded-xl border border-lime/25 bg-lime/10 opacity-0" />
          {NAV.map((n, i) => {
            const Icon = n.icon;
            return (
              <Link
                key={n.href}
                href={n.href}
                data-link
                data-side-item
                className={cn("relative z-10 flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors", i === activeIdx ? "text-lime" : "text-[var(--muted)] hover:text-white")}
              >
                <Icon className="h-[18px] w-[18px]" />
                {n.label}
              </Link>
            );
          })}
        </nav>

        <div className="mt-auto">
          {running.length > 0 ? (
            <div className="card space-y-3 p-4">
              <div className="flex items-center gap-2 text-xs font-semibold"><span className="live-dot" /> {running.length === 1 ? "Hunt running" : `${running.length} hunts running`}</div>
              {running.slice(0, 3).map((j) => (
                <Link key={j.id} href={j.campaignId ? `/app/campaigns/${j.campaignId}` : "/app/campaigns"} className="block">
                  <div className="truncate text-sm">{j.campaignName ?? j.label}</div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/10">
                    <div className="h-full rounded-full bg-lime transition-all duration-700" style={{ width: `${j.total ? (j.processed / j.total) * 100 : 5}%` }} />
                  </div>
                  <div className="mt-1 text-[11px] text-[var(--muted)]">{j.processed}/{j.total} scanned · {j.found} qualified</div>
                </Link>
              ))}
              {running.length > 3 && <Link href="/app/campaigns" className="block text-[11px] text-[var(--muted)] hover:text-lime">+{running.length - 3} more →</Link>}
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-[var(--line-strong)] p-4 text-xs leading-relaxed text-[var(--muted)]">
              Keep outreach relevant, honour opt-outs, and never email people who&apos;ve asked you to stop.
            </div>
          )}
          <button onClick={logout} className="mt-3 flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium text-[var(--muted)] transition-colors hover:text-white">
            <LogOut className="h-[18px] w-[18px]" /> Sign out
          </button>
        </div>
      </aside>

      {/* mobile nav */}
      <header className="sticky top-0 z-40 border-b border-[var(--line)] bg-ink-900/80 backdrop-blur-xl lg:hidden">
        <div className="flex items-center gap-2 overflow-x-auto px-3 py-2.5">
          <Link href="/" className="mr-1 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-lime text-ink-950"><Zap className="h-4 w-4" strokeWidth={3} /></Link>
          {NAV.map((n, i) => (
            <Link key={n.href} href={n.href} className={cn("flex shrink-0 items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium", i === activeIdx ? "bg-lime/10 text-lime" : "text-[var(--muted)]")}>
              <n.icon className="h-4 w-4" /> {n.label}
            </Link>
          ))}
        </div>
      </header>

      <main ref={mainRef} className="px-4 py-8 sm:px-8 lg:ml-[248px] lg:px-12 lg:py-12">
        <div className="mx-auto max-w-[1180px]">{children}</div>
      </main>
    </div>
  );
}
