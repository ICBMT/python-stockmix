"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { CheckCircle2, Info, Loader2, XCircle } from "lucide-react";
import { gsap, useGSAP } from "./gsap";
import { cn } from "@/lib/client";

/* ---------------- toasts ---------------- */
type Toast = { id: number; msg: string; kind: "ok" | "err" | "info" };
const ToastCtx = createContext<(msg: string, kind?: Toast["kind"]) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const idRef = useRef(0);
  const push = useCallback((msg: string, kind: Toast["kind"] = "ok") => {
    const id = ++idRef.current;
    setItems((t) => [...t.slice(-3), { id, msg, kind }]);
    setTimeout(() => setItems((t) => t.filter((x) => x.id !== id)), 4600);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed right-4 bottom-4 z-[200] flex w-[min(92vw,380px)] flex-col gap-2">
        {items.map((t) => (
          <ToastItem key={t.id} t={t} />
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

function ToastItem({ t }: { t: Toast }) {
  const ref = useRef<HTMLDivElement>(null);
  useGSAP(() => {
    gsap.fromTo(ref.current, { x: 60, opacity: 0, scale: 0.96 }, { x: 0, opacity: 1, scale: 1, duration: 0.5, ease: "back.out(1.6)" });
    gsap.to(ref.current, { opacity: 0, x: 40, duration: 0.4, delay: 4.1, ease: "power2.in" });
  }, []);
  const Icon = t.kind === "ok" ? CheckCircle2 : t.kind === "err" ? XCircle : Info;
  return (
    <div
      ref={ref}
      className={cn(
        "pointer-events-auto flex items-start gap-3 rounded-2xl border bg-ink-800/95 px-4 py-3 text-sm shadow-2xl backdrop-blur",
        t.kind === "ok" && "border-lime/30",
        t.kind === "err" && "border-coral/40",
        t.kind === "info" && "border-violet/40",
      )}
    >
      <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", t.kind === "ok" && "text-lime", t.kind === "err" && "text-coral", t.kind === "info" && "text-violet")} />
      <span className="leading-snug">{t.msg}</span>
    </div>
  );
}

/* ---------------- counter ---------------- */
export function Counter({ value, suffix = "", prefix = "", duration = 1.4, className }: { value: number; suffix?: string; prefix?: string; duration?: number; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const last = useRef(0);
  useEffect(() => {
    const obj = { v: last.current };
    const tween = gsap.to(obj, {
      v: value,
      duration,
      ease: "power3.out",
      onUpdate: () => {
        if (ref.current) ref.current.textContent = `${prefix}${Math.round(obj.v).toLocaleString()}${suffix}`;
      },
      onComplete: () => {
        last.current = value;
      },
    });
    return () => {
      tween.kill();
      last.current = obj.v;
    };
  }, [value, suffix, prefix, duration]);
  return (
    <span ref={ref} className={className}>
      {prefix}0{suffix}
    </span>
  );
}

/* ---------------- magnetic wrapper ---------------- */
export function Magnetic({ children, strength = 0.35, className }: { children: ReactNode; strength?: number; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useGSAP(
    () => {
      const el = ref.current;
      if (!el || window.matchMedia("(pointer: coarse)").matches) return;
      const xTo = gsap.quickTo(el, "x", { duration: 0.5, ease: "power3.out" });
      const yTo = gsap.quickTo(el, "y", { duration: 0.5, ease: "power3.out" });
      const move = (e: MouseEvent) => {
        const r = el.getBoundingClientRect();
        xTo((e.clientX - (r.left + r.width / 2)) * strength);
        yTo((e.clientY - (r.top + r.height / 2)) * strength);
      };
      const leave = () => {
        xTo(0);
        yTo(0);
      };
      el.addEventListener("mousemove", move);
      el.addEventListener("mouseleave", leave);
      return () => {
        el.removeEventListener("mousemove", move);
        el.removeEventListener("mouseleave", leave);
      };
    },
    { scope: ref },
  );
  return (
    <div ref={ref} className={cn("inline-block", className)}>
      {children}
    </div>
  );
}

/* ---------------- small visual bits ---------------- */
export function MixBar({ soldPct, className, animate = true }: { soldPct: number; className?: string; animate?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useGSAP(
    () => {
      if (!animate) return;
      gsap.fromTo(ref.current!.querySelector("[data-sold]"), { width: "0%" }, { width: `${soldPct}%`, duration: 1.1, ease: "power3.out" });
    },
    { dependencies: [soldPct], scope: ref },
  );
  return (
    <div ref={ref} className={cn("h-2 w-full overflow-hidden rounded-full bg-lime/70", className)}>
      <div data-sold className="h-full rounded-full bg-coral" style={animate ? undefined : { width: `${soldPct}%` }} />
    </div>
  );
}

export function ScoreRing({ score, size = 40 }: { score: number; size?: number }) {
  const r = (size - 6) / 2;
  const c = 2 * Math.PI * r;
  const ref = useRef<SVGCircleElement>(null);
  useGSAP(
    () => {
      gsap.fromTo(ref.current, { strokeDashoffset: c }, { strokeDashoffset: c * (1 - score / 100), duration: 1.2, ease: "power3.out" });
    },
    { dependencies: [score, c] },
  );
  const color = score >= 75 ? "#c8ff3e" : score >= 45 ? "#ffb84d" : "#8a90a8";
  return (
    <div className="relative grid place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} stroke="rgba(255,255,255,0.08)" strokeWidth="3" fill="none" />
        <circle ref={ref} cx={size / 2} cy={size / 2} r={r} stroke={color} strokeWidth="3" fill="none" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c} />
      </svg>
      <span className="absolute text-[11px] font-bold tabular-nums">{score}</span>
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn("h-4 w-4 animate-spin", className)} />;
}

export function PageHeader({ eyebrow, title, sub, actions }: { eyebrow?: ReactNode; title: string; sub?: string; actions?: ReactNode }) {
  return (
    <div data-reveal className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div>
        {eyebrow && <div className="eyebrow mb-2">{eyebrow}</div>}
        <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">{title}</h1>
        {sub && <p className="mt-2 max-w-2xl text-sm text-[var(--muted)]">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Empty({ icon, title, sub, action }: { icon: ReactNode; title: string; sub?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
      <div className="mb-4 grid h-14 w-14 place-items-center rounded-2xl border border-[var(--line)] bg-white/5 text-[var(--muted)]">{icon}</div>
      <div className="text-lg font-semibold">{title}</div>
      {sub && <p className="mt-1 max-w-sm text-sm text-[var(--muted)]">{sub}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

/** Staggers children marked with [data-item] whenever `key` changes. */
export function useStagger(scope: React.RefObject<HTMLElement | null>, key: unknown, selector = "[data-item]") {
  useGSAP(
    () => {
      const els = scope.current?.querySelectorAll(selector);
      if (!els?.length) return;
      gsap.fromTo(els, { y: 18, opacity: 0 }, { y: 0, opacity: 1, duration: 0.55, ease: "power3.out", stagger: { each: 0.035, from: "start" }, clearProps: "transform,opacity" });
    },
    { dependencies: [key], scope },
  );
}
