"use client";

import Link from "next/link";
import { useRef, type ReactNode } from "react";
import {
  ArrowRight, Backpack, Camera, Gem, Glasses, Footprints, Headphones, Mail, Radar, Shield, Shirt, Sparkles, Table2, Timer, Watch, Zap, Lamp, Guitar, Gamepad2, Palette, Bike, BookOpen, Coffee,
} from "lucide-react";
import { gsap, ScrollTrigger, useGSAP, prefersReducedMotion } from "./gsap";
import { Magnetic } from "./ui";

const ICONS = [Shirt, Watch, Gem, Glasses, Footprints, Backpack, Headphones, Camera, Lamp, Guitar, Gamepad2, Palette, Bike, BookOpen, Coffee, Shirt];
const SOLD_INITIAL = new Set([1, 4, 6, 9, 11, 14]);
const NICHE_WORDS = ["Thrift & Vintage", "Secondhand & Resale", "Antiques & Collectibles", "Sustainable & Upcycled", "Streetwear Drops", "One-of-a-kind finds", "Limited releases", "Small-batch goods"];

function Words({ text, className }: { text: string; className?: string }) {
  return (
    <>
      {text.split(" ").map((w, i) => (
        <span key={i} className="inline-block overflow-hidden pb-[0.08em] align-bottom">
          <span data-hero-word className={`inline-block ${className ?? ""}`}>
            {w}&nbsp;
          </span>
        </span>
      ))}
    </>
  );
}

function StockBoard() {
  const ref = useRef<HTMLDivElement>(null);
  useGSAP(
    () => {
      const root = ref.current!;
      const tiles = gsap.utils.toArray<HTMLElement>("[data-tile]", root);
      const mixEl = root.querySelector<HTMLElement>("[data-mix]")!;
      const barEl = root.querySelector<HTMLElement>("[data-mixbar]")!;
      const countEl = root.querySelector<HTMLElement>("[data-mixcount]")!;
      const paint = () => {
        const sold = tiles.filter((t) => t.dataset.state === "1").length;
        const pct = Math.round((sold / tiles.length) * 100);
        mixEl.textContent = `${pct}%`;
        countEl.textContent = `${sold} of ${tiles.length} sold out`;
        gsap.to(barEl, { width: `${pct}%`, duration: 0.5, ease: "power2.out" });
      };
      paint();
      if (prefersReducedMotion()) return;

      gsap.fromTo(tiles, { scale: 0.7, opacity: 0, y: 30 }, { scale: 1, opacity: 1, y: 0, duration: 0.7, ease: "back.out(1.5)", stagger: { each: 0.045, from: "random" }, delay: 1.6 });
      gsap.fromTo("[data-scan]", { yPercent: -10 }, { yPercent: 1000, duration: 3.2, ease: "none", repeat: -1, repeatDelay: 0.6 });
      gsap.to("[data-board]", { y: -10, duration: 3, ease: "sine.inOut", yoyo: true, repeat: -1 });

      const flip = () => {
        const t = gsap.utils.random(tiles);
        const toSold = t.dataset.state !== "1";
        gsap.timeline()
          .to(t, { rotationY: 90, duration: 0.22, ease: "power2.in" })
          .add(() => {
            t.dataset.state = toSold ? "1" : "0";
            const ov = t.querySelector<HTMLElement>("[data-overlay]")!;
            ov.style.opacity = toSold ? "1" : "0";
            paint();
          })
          .to(t, { rotationY: 0, duration: 0.35, ease: "back.out(2)" });
      };
      const id = window.setInterval(flip, 950);
      return () => window.clearInterval(id);
    },
    { scope: ref },
  );

  return (
    <div ref={ref} className="relative mx-auto w-full max-w-[520px]" style={{ perspective: 1200 }}>
      <div data-board className="card glow-border overflow-hidden p-5">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-[var(--muted)]">
            <span className="live-dot" /> LIVE STOCK SCAN
          </div>
          <span className="chip font-mono">/products.json</span>
        </div>
        <div className="relative grid grid-cols-4 gap-2.5">
          <div data-scan className="pointer-events-none absolute inset-x-0 -top-10 z-10 h-10 bg-gradient-to-b from-transparent via-lime/25 to-transparent" />
          {ICONS.map((Icon, i) => {
            const sold = SOLD_INITIAL.has(i);
            return (
              <div
                key={i}
                data-tile
                data-state={sold ? "1" : "0"}
                className="relative grid aspect-square place-items-center overflow-hidden rounded-2xl border border-[var(--line)]"
                style={{ background: `linear-gradient(145deg, hsl(${(i * 47) % 360} 28% 18%), hsl(${(i * 47 + 40) % 360} 30% 10%))` }}
              >
                <Icon className="h-7 w-7 text-white/80" strokeWidth={1.5} />
                <div className="absolute bottom-1.5 left-1.5 h-1.5 w-1.5 rounded-full bg-lime" />
                <div data-overlay className="absolute inset-0 grid place-items-center bg-coral/80 backdrop-blur-[1px] transition-none" style={{ opacity: sold ? 1 : 0 }}>
                  <span className="-rotate-12 rounded border-2 border-white/90 px-1.5 py-0.5 text-[9px] font-black tracking-widest text-white">SOLD OUT</span>
                </div>
              </div>
            );
          })}
        </div>
        <div className="mt-5 rounded-2xl border border-[var(--line)] bg-black/30 p-4">
          <div className="flex items-end justify-between">
            <div>
              <div className="text-[11px] font-semibold tracking-widest text-[var(--muted)]">STOCK MIX</div>
              <div data-mix className="text-4xl font-semibold tracking-tight tabular-nums">0%</div>
            </div>
            <div className="text-right">
              <span className="chip chip-lime">MIXED INVENTORY</span>
              <div data-mixcount className="mt-1.5 text-xs text-[var(--muted)]" />
            </div>
          </div>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-lime/70">
            <div data-mixbar className="h-full rounded-full bg-coral" style={{ width: "0%" }} />
          </div>
        </div>
      </div>
      <div data-float className="card absolute -top-6 -left-6 hidden items-center gap-3 px-4 py-3 shadow-2xl md:flex">
        <div className="grid h-9 w-9 place-items-center rounded-xl bg-lime/15 text-lime"><Mail className="h-4 w-4" /></div>
        <div>
          <div className="text-xs font-semibold">hello@thriftcollective.co</div>
          <div className="text-[11px] text-[var(--muted)]">public contact found</div>
        </div>
      </div>
      <div data-float className="card absolute -right-5 -bottom-6 hidden items-center gap-3 px-4 py-3 shadow-2xl md:flex">
        <div className="grid h-9 w-9 place-items-center rounded-xl bg-violet/20 text-violet"><Sparkles className="h-4 w-4" /></div>
        <div>
          <div className="text-xs font-semibold">Draft ready</div>
          <div className="text-[11px] text-[var(--muted)]">written with Gemini</div>
        </div>
      </div>
    </div>
  );
}

const FEATURES: { icon: ReactNode; title: string; body: string; span?: string }[] = [
  { icon: <Radar className="h-5 w-5" />, title: "Brief → playbook", body: "Write who to target, what to promote and how. Gemini turns it into search queries, qualifying criteria and an email angle you can edit.", span: "md:col-span-2" },
  { icon: <Table2 className="h-5 w-5" />, title: "AI lead qualification", body: "Every site is read and scored 0–100 against your brief, with the reason and personalisation hooks saved." },
  { icon: <Sparkles className="h-5 w-5" />, title: "Gemini writing, with a key pool", body: "Paste up to 500 keys. We rotate, cool down on 429s, and fail over automatically.", },
  { icon: <Mail className="h-5 w-5" />, title: "Brevo delivery", body: "Verified senders, per-day caps, live credit balance — manual send by default.", },
  { icon: <Timer className="h-5 w-5" />, title: "Continuous autopilot + follow-ups", body: "Hunts across all active campaigns, writes with free Gemini, sends via free Brevo and follows up on silent leads — in small, spaced-out batches. Off until you explicitly confirm.", span: "md:col-span-2" },
];

const STEPS = [
  { n: "01", t: "Brief", d: "Describe your audience, your offer and your angle — or start from a preset. The agent drafts the playbook." },
  { n: "02", t: "Hunt & qualify", d: "Free web search finds candidates; each site is read, scored against your brief and checked for public contact details. Private targets are blocked." },
  { n: "03", t: "Draft", d: "Gemini writes a short, specific email using real details from the lead's site. You edit it — or let autopilot send." },
  { n: "04", t: "Send, responsibly", d: "Suppression list, de-duplication, daily caps and an opt-out footer protect you and your recipients." },
];

export default function Landing() {
  const root = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      const reduce = prefersReducedMotion();
      const seen = typeof window !== "undefined" && sessionStorage.getItem("sm-intro") === "1";
      const skipIntro = seen || reduce;

      // ---- cursor glow
      const glow = root.current!.querySelector<HTMLElement>("[data-cursor]");
      if (glow && !window.matchMedia("(pointer: coarse)").matches) {
        const gx = gsap.quickTo(glow, "x", { duration: 0.8, ease: "power3.out" });
        const gy = gsap.quickTo(glow, "y", { duration: 0.8, ease: "power3.out" });
        window.addEventListener("mousemove", (e) => {
          gx(e.clientX);
          gy(e.clientY);
        });
      }

      // ---- intro
      const pre = root.current!.querySelector<HTMLElement>("[data-preloader]")!;
      const intro = gsap.timeline({ defaults: { ease: "power4.out" } });
      if (skipIntro) {
        gsap.set(pre, { display: "none" });
      } else {
        const counter = { v: 0 };
        const pctEl = pre.querySelector<HTMLElement>("[data-pre-pct]")!;
        intro
          .to(counter, { v: 100, duration: 1.2, ease: "power2.inOut", onUpdate: () => (pctEl.textContent = String(Math.round(counter.v)).padStart(3, "0")) })
          .to("[data-pre-bar]", { scaleX: 1, duration: 1.2, ease: "power2.inOut" }, 0)
          .to("[data-pre-inner]", { opacity: 0, y: -20, duration: 0.4 }, ">-0.05")
          .to(pre, { yPercent: -100, duration: 0.95, ease: "power4.inOut" }, ">-0.1")
          .set(pre, { display: "none" });
        sessionStorage.setItem("sm-intro", "1");
      }
      intro
        .from("[data-nav]", { y: -40, opacity: 0, duration: 0.8 }, skipIntro ? 0 : "-=0.5")
        .from("[data-hero-chip]", { y: 20, opacity: 0, duration: 0.7 }, "<0.1")
        .from("[data-hero-word]", { yPercent: 115, rotate: 4, duration: 1, stagger: 0.055 }, "<0.05")
        .from("[data-hero-sub]", { y: 24, opacity: 0, duration: 0.8 }, "-=0.55")
        .from("[data-hero-cta] > *", { y: 20, opacity: 0, duration: 0.7, stagger: 0.1 }, "-=0.6")
        .from("[data-hero-proof]", { opacity: 0, duration: 0.8 }, "-=0.4");

      if (reduce) return;

      // ---- ambient blobs
      gsap.to("[data-blob='1']", { x: 80, y: 50, scale: 1.2, duration: 9, ease: "sine.inOut", yoyo: true, repeat: -1 });
      gsap.to("[data-blob='2']", { x: -90, y: -40, scale: 0.85, duration: 11, ease: "sine.inOut", yoyo: true, repeat: -1 });
      gsap.to("[data-float]", { y: "+=12", duration: 2.6, ease: "sine.inOut", yoyo: true, repeat: -1, stagger: 0.7 });

      // ---- hero parallax on scroll
      gsap.to("[data-hero-copy]", { yPercent: -12, opacity: 0.2, ease: "none", scrollTrigger: { trigger: "[data-hero]", start: "top top", end: "bottom top", scrub: true } });

      // ---- features
      ScrollTrigger.batch("[data-feature]", {
        start: "top 88%",
        onEnter: (els) => gsap.fromTo(els, { y: 60, opacity: 0, scale: 0.96 }, { y: 0, opacity: 1, scale: 1, duration: 0.9, ease: "power3.out", stagger: 0.12, overwrite: true }),
      });
      gsap.utils.toArray<HTMLElement>("[data-spot]").forEach((el) => {
        el.addEventListener("mousemove", (e) => {
          const r = el.getBoundingClientRect();
          el.style.setProperty("--mx", `${e.clientX - r.left}px`);
          el.style.setProperty("--my", `${e.clientY - r.top}px`);
        });
      });

      // ---- section headings
      gsap.utils.toArray<HTMLElement>("[data-heading]").forEach((h) => {
        gsap.from(h.children, { y: 40, opacity: 0, duration: 0.9, stagger: 0.1, ease: "power3.out", scrollTrigger: { trigger: h, start: "top 85%" } });
      });

      // ---- steps w/ scrubbed progress line
      gsap.fromTo("[data-line]", { scaleY: 0 }, { scaleY: 1, ease: "none", transformOrigin: "top", scrollTrigger: { trigger: "[data-steps]", start: "top 70%", end: "bottom 70%", scrub: 0.6 } });
      gsap.utils.toArray<HTMLElement>("[data-step]").forEach((s, i) => {
        gsap.from(s, { x: i % 2 ? 80 : -80, opacity: 0, duration: 1, ease: "power3.out", scrollTrigger: { trigger: s, start: "top 82%" } });
        gsap.fromTo(s.querySelector("[data-dot]"), { scale: 0.4, backgroundColor: "#232838" }, { scale: 1, backgroundColor: "#c8ff3e", duration: 0.5, ease: "back.out(3)", scrollTrigger: { trigger: s, start: "top 72%", toggleActions: "play none none reverse" } });
      });

      // ---- counters
      gsap.utils.toArray<HTMLElement>("[data-count]").forEach((el) => {
        const to = Number(el.dataset.count);
        const suffix = el.dataset.suffix ?? "";
        const o = { v: 0 };
        gsap.to(o, { v: to, duration: 2, ease: "power3.out", scrollTrigger: { trigger: el, start: "top 90%", once: true }, onUpdate: () => (el.textContent = `${Math.round(o.v).toLocaleString()}${suffix}`) });
      });

      // ---- CTA
      gsap.from("[data-cta] > *", { y: 50, opacity: 0, stagger: 0.12, duration: 1, ease: "power3.out", scrollTrigger: { trigger: "[data-cta]", start: "top 80%" } });
      gsap.to("[data-cta-blob]", { yPercent: -30, ease: "none", scrollTrigger: { trigger: "[data-cta]", start: "top bottom", end: "bottom top", scrub: true } });
    },
    { scope: root },
  );

  return (
    <div ref={root} className="relative overflow-hidden">
      {/* preloader */}
      <div data-preloader className="fixed inset-0 z-[300] grid place-items-center bg-ink-950">
        <div data-pre-inner className="w-[min(80vw,360px)]">
          <div className="mb-4 flex items-end justify-between">
            <div className="text-2xl font-semibold tracking-tight">StockMix<span className="text-lime">.</span></div>
            <div data-pre-pct className="font-mono text-sm text-[var(--muted)]">000</div>
          </div>
          <div className="h-[3px] overflow-hidden rounded-full bg-white/10">
            <div data-pre-bar className="h-full origin-left scale-x-0 bg-gradient-to-r from-lime to-coral" />
          </div>
        </div>
      </div>

      <div data-cursor className="pointer-events-none fixed top-0 left-0 z-0 hidden h-[520px] w-[520px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-lime/[0.07] blur-[110px] md:block" />

      {/* nav */}
      <header data-nav className="fixed inset-x-0 top-0 z-50">
        <div className="mx-auto mt-4 flex max-w-6xl items-center justify-between rounded-2xl border border-[var(--line)] bg-ink-900/70 px-4 py-2.5 backdrop-blur-xl">
          <Link href="/" className="flex items-center gap-2 text-lg font-semibold tracking-tight">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-lime text-ink-950"><Zap className="h-4 w-4" strokeWidth={3} /></span>
            StockMix
          </Link>
          <nav className="hidden items-center gap-7 text-sm text-[var(--muted)] md:flex">
            <a href="#features" className="transition hover:text-white">Features</a>
            <a href="#how" className="transition hover:text-white">How it works</a>
            <a href="#trust" className="transition hover:text-white">Responsible by design</a>
          </nav>
          <Link href="/app" className="btn btn-primary btn-sm">Open workspace <ArrowRight className="h-3.5 w-3.5" /></Link>
        </div>
      </header>

      {/* hero */}
      <section data-hero className="relative isolate px-5 pt-36 pb-28 md:pt-44">
        <div className="grid-bg absolute inset-0 -z-10" />
        <div data-blob="1" className="absolute -top-20 left-[8%] -z-10 h-[420px] w-[420px] rounded-full bg-lime/20 blur-[120px]" />
        <div data-blob="2" className="absolute top-40 right-[4%] -z-10 h-[460px] w-[460px] rounded-full bg-coral/20 blur-[130px]" />
        <div className="mx-auto grid max-w-6xl items-center gap-16 lg:grid-cols-[1.1fr_0.9fr]">
          <div data-hero-copy>
            <div data-hero-chip className="chip chip-lime mb-6"><span className="live-dot" /> v3 · now a universal AI marketing agent</div>
            <h1 className="text-[clamp(2.7rem,6.4vw,5.4rem)] leading-[0.98] font-semibold tracking-[-0.04em]">
              <Words text="Tell the agent who to reach." />
              <br />
              <Words text="It runs the" className="text-gradient" />
              <Words text="whole campaign." className="text-gradient" />
            </h1>
            <p data-hero-sub className="mt-7 max-w-xl text-lg leading-relaxed text-[var(--muted)]">
              Describe who you want to reach, what you are promoting and how. The agent builds the playbook, finds and qualifies matching businesses across the open web, writes personal emails with Gemini, sends them through Brevo and follows up — hands-free, inside free-tier limits.
            </p>
            <div data-hero-cta className="mt-9 flex flex-wrap items-center gap-3">
              <Magnetic><Link href="/app/campaigns/new" className="btn btn-primary h-12 px-6 text-[0.95rem]">Brief the agent <ArrowRight className="h-4 w-4" /></Link></Magnetic>
              <Magnetic><Link href="/app" className="btn h-12 px-6 text-[0.95rem]">See the workspace</Link></Magnetic>
            </div>
            <div data-hero-proof className="mt-10 flex flex-wrap items-center gap-x-8 gap-y-3 text-xs text-[var(--muted)]">
              <span className="flex items-center gap-2"><Shield className="h-3.5 w-3.5 text-lime" /> SSRF-guarded scanning</span>
              <span className="flex items-center gap-2"><Shield className="h-3.5 w-3.5 text-lime" /> Do-not-contact list</span>
              <span className="flex items-center gap-2"><Shield className="h-3.5 w-3.5 text-lime" /> Manual send by default</span>
            </div>
          </div>
          <StockBoard />
        </div>
      </section>

      {/* marquee */}
      <section className="marquee relative border-y border-[var(--line)] bg-ink-900/60 py-5">
        <div className="marquee-track">
          {[0, 1].map((k) => (
            <div key={k} className="flex shrink-0 items-center gap-10 pr-10">
              {NICHE_WORDS.map((w) => (
                <span key={w + k} className="flex items-center gap-10 text-2xl font-semibold tracking-tight text-white/70">
                  {w}
                  <span className="h-2 w-2 rounded-full bg-coral" />
                </span>
              ))}
            </div>
          ))}
        </div>
      </section>

      {/* features */}
      <section id="features" className="relative px-5 py-32">
        <div className="mx-auto max-w-6xl">
          <div data-heading className="mb-14 max-w-2xl">
            <div className="eyebrow mb-3">Everything in one workspace</div>
            <h2 className="text-4xl font-semibold tracking-tight md:text-5xl">From raw storefront to sent email — without leaving the tab.</h2>
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            {FEATURES.map((f) => (
              <div
                key={f.title}
                data-feature
                data-spot
                className={`card card-pad group relative overflow-hidden p-7 ${f.span ?? ""}`}
                style={{ ["--mx" as string]: "50%", ["--my" as string]: "0%" }}
              >
                <div className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 group-hover:opacity-100" style={{ background: "radial-gradient(320px circle at var(--mx) var(--my), rgba(200,255,62,0.13), transparent 60%)" }} />
                <div className="relative">
                  <div className="mb-5 grid h-11 w-11 place-items-center rounded-xl border border-lime/30 bg-lime/10 text-lime">{f.icon}</div>
                  <h3 className="text-xl font-semibold tracking-tight">{f.title}</h3>
                  <p className="mt-2 max-w-md text-[0.95rem] leading-relaxed text-[var(--muted)]">{f.body}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* stats */}
      <section className="px-5 pb-28">
        <div className="card glow-border mx-auto grid max-w-6xl grid-cols-2 gap-8 p-10 md:grid-cols-4">
          {[
            { n: 100, s: "", l: "point AI fit score per lead" },
            { n: 500, s: "", l: "Gemini keys in the rotation pool" },
            { n: 3, s: "", l: "ready-made campaign presets" },
            { n: 100, s: "", l: "point lead score" },
          ].map((s) => (
            <div key={s.l}>
              <div data-count={s.n} data-suffix={s.s} className="text-gradient text-5xl font-semibold tracking-tight tabular-nums">0</div>
              <div className="mt-2 text-sm text-[var(--muted)]">{s.l}</div>
            </div>
          ))}
        </div>
      </section>

      {/* how it works */}
      <section id="how" className="px-5 py-24">
        <div className="mx-auto max-w-4xl">
          <div data-heading className="mb-16 text-center">
            <div className="eyebrow mb-3">How it works</div>
            <h2 className="text-4xl font-semibold tracking-tight md:text-5xl">Four steps. One pipeline.</h2>
          </div>
          <div data-steps className="relative">
            <div className="absolute top-0 bottom-0 left-[19px] w-px bg-white/10 md:left-1/2" />
            <div data-line className="absolute top-0 bottom-0 left-[19px] w-px origin-top bg-gradient-to-b from-lime to-coral md:left-1/2" />
            <div className="space-y-16">
              {STEPS.map((s, i) => (
                <div key={s.n} data-step className={`relative grid items-center gap-6 pl-14 md:grid-cols-2 md:pl-0 ${i % 2 ? "" : ""}`}>
                  <div data-dot className="absolute top-2 left-[10px] h-5 w-5 rounded-full border-4 border-ink-950 bg-ink-600 md:left-1/2 md:-translate-x-1/2" />
                  <div className={`${i % 2 ? "md:col-start-2 md:pl-14" : "md:pr-14 md:text-right"}`}>
                    <div className="font-mono text-sm text-lime">{s.n}</div>
                    <h3 className="mt-1 text-2xl font-semibold tracking-tight">{s.t}</h3>
                    <p className="mt-2 leading-relaxed text-[var(--muted)]">{s.d}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* trust */}
      <section id="trust" className="px-5 py-24">
        <div className="mx-auto grid max-w-6xl gap-10 md:grid-cols-[1fr_1.2fr]">
          <div data-heading>
            <div className="eyebrow mb-3">Responsible by design</div>
            <h2 className="text-4xl font-semibold tracking-tight">Outreach that respects the inbox.</h2>
            <p className="mt-4 leading-relaxed text-[var(--muted)]">Nothing is sent without your say-so unless you deliberately enable the daily run. Every send is checked against your suppression list, de-duplicated by recipient and capped per day.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {["Private, loopback & non-HTTP targets are blocked", "Opt-out footer appended to every email", "Successful sends de-duplicated by address", "API keys are masked and never returned to the browser"].map((t) => (
              <div key={t} data-feature className="card flex items-start gap-3 p-5">
                <Shield className="mt-0.5 h-4 w-4 shrink-0 text-lime" />
                <span className="text-sm leading-relaxed">{t}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* cta */}
      <section className="relative isolate px-5 pt-20 pb-32">
        <div data-cta-blob className="absolute top-10 left-1/2 -z-10 h-[420px] w-[720px] -translate-x-1/2 rounded-full bg-gradient-to-r from-lime/20 to-coral/20 blur-[120px]" />
        <div data-cta className="mx-auto max-w-3xl text-center">
          <h2 className="text-5xl font-semibold tracking-[-0.03em] md:text-6xl">Your next ten best customers are <span className="text-gradient">already out there.</span></h2>
          <p className="mx-auto mt-5 max-w-xl text-[var(--muted)]">Brief the agent once, press launch, and watch qualified leads land within minutes.</p>
          <div className="mt-9"><Magnetic><Link href="/app/campaigns" className="btn btn-primary h-14 px-8 text-base">Launch the hunter <ArrowRight className="h-5 w-5" /></Link></Magnetic></div>
        </div>
      </section>

      <footer className="border-t border-[var(--line)] px-5 py-8 text-center text-xs text-[var(--muted)]">
        StockMix Agent · Use responsibly and follow the laws that apply to your outreach.
      </footer>
    </div>
  );
}
