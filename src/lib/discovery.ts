import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { campaigns, leads, seenDomains } from "@/db/schema";
import { isAuthKey, normalizeGoogleKey } from "./google-key";
import { normalizeDomain } from "./net";
import { getSetting } from "./settings";

/**
 * Free lead discovery — no paid API required.
 *   1. Bing web search (HTML)        — free, no key
 *   2. DuckDuckGo Lite (HTML)        — free, no key (fallback)
 *   3. Google Custom Search          — optional, only if you configured a key (100 free queries/day)
 * Candidates are later verified and qualified by the scanner, so noisy results are fine.
 */

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

const BLOCKED_SUFFIXES = [
  "google.com", "bing.com", "microsoft.com", "duckduckgo.com", "yahoo.com", "facebook.com", "instagram.com", "youtube.com",
  "pinterest.com", "twitter.com", "x.com", "reddit.com", "tiktok.com", "shopify.com", "wikipedia.org", "amazon.com", "amazon.co.uk",
  "ebay.com", "ebay.co.uk", "etsy.com", "linkedin.com", "medium.com", "quora.com", "yelp.com", "depop.com", "poshmark.com",
  "thredup.com", "mercari.com", "vinted.com", "walmart.com", "target.com", "trustpilot.com", "tripadvisor.com", "github.com",
  "wordpress.com", "blogspot.com", "wixsite.com", "bigcartel.com", "crunchbase.com", "clutch.co", "glassdoor.com", "indeed.com", "facebook.net", "maps.google.com", "booking.com", "expedia.com", "forbes.com", "vogue.com", "nytimes.com",
  "buzzfeed.com", "apple.com", "flickr.com", "tumblr.com", "substack.com", "cloudflare.com", "w3.org", "archive.org",
];

export function isBlockedDomain(host: string): boolean {
  return BLOCKED_SUFFIXES.some((b) => host === b || host.endsWith(`.${b}`));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function decodeBingHref(href: string): string | null {
  const clean = href.replace(/&amp;/g, "&");
  try {
    const u = new URL(clean);
    if (/(^|\.)bing\.com$/.test(u.hostname)) {
      if (!u.pathname.startsWith("/ck/a")) return null;
      const p = u.searchParams.get("u");
      if (p && p.startsWith("a1")) return Buffer.from(p.slice(2), "base64url").toString("utf8");
      return null;
    }
    return clean;
  } catch {
    return null;
  }
}

async function bingSearch(q: string, page: number): Promise<string[]> {
  const url = `https://www.bing.com/search?q=${encodeURIComponent(q)}&first=${page * 10 + 1}&count=30&setmkt=en-US&setlang=en-US`;
  const res = await fetch(url, {
    headers: { "User-Agent": BROWSER_UA, "Accept-Language": "en-US,en;q=0.9", Accept: "text/html" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Bing ${res.status}`);
  const html = await res.text();
  const out: string[] = [];
  for (const block of html.split('<li class="b_algo"').slice(1)) {
    const m = block.match(/href="(https?:\/\/[^"]+)"/);
    const real = m ? decodeBingHref(m[1]) : null;
    if (real) out.push(real);
  }
  return out;
}

async function ddgSearch(q: string, page: number): Promise<string[]> {
  const body = new URLSearchParams({ q, ...(page > 0 ? { s: String(page * 30), dc: String(page * 30 + 1) } : {}) });
  const res = await fetch("https://lite.duckduckgo.com/lite/", {
    method: "POST",
    headers: { "User-Agent": BROWSER_UA, "Content-Type": "application/x-www-form-urlencoded", Accept: "text/html" },
    body,
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`DuckDuckGo ${res.status}`);
  const html = await res.text();
  const out: string[] = [];
  for (const tag of html.match(/<a[^>]+class=['"]result-link['"][^>]*>/g) ?? []) {
    const h = tag.match(/href=["']([^"']+)["']/)?.[1];
    if (!h) continue;
    try {
      const u = new URL(h.startsWith("//") ? `https:${h}` : h.replace(/&amp;/g, "&"));
      const real = u.searchParams.get("uddg") ?? (u.hostname.endsWith("duckduckgo.com") ? null : u.toString());
      if (real) out.push(real);
    } catch {
      /* skip */
    }
  }
  return out;
}

async function googleSearch(q: string, page: number): Promise<string[] | null> {
  const s = await getSetting("search");
  // Accepts any Google key format (AIza… or AQ.…); Google decides whether it may call this API.
  const key = normalizeGoogleKey(s.googleKey || process.env.GOOGLE_CSE_API_KEY || "");
  const cx = (s.googleCx || process.env.GOOGLE_CSE_CX || "").trim();
  if (!key || !cx) return null;
  const res = await fetch(
    `https://www.googleapis.com/customsearch/v1?key=${encodeURIComponent(key)}&cx=${encodeURIComponent(cx)}&q=${encodeURIComponent(q)}&start=${page * 10 + 1}`,
    { signal: AbortSignal.timeout(15000) },
  );
  if (!res.ok) {
    const hint = isAuthKey(key) && res.status >= 400 && res.status < 500 ? " — AQ. keys are meant for the Gemini API; Custom Search may need a Cloud Console key with the Custom Search API enabled" : "";
    throw new Error(`Google CSE ${res.status}${hint}`);
  }
  const d = (await res.json()) as { items?: { link: string }[] };
  return (d.items ?? []).map((i) => i.link);
}

/** Run one query through the provider chain until one returns results. */
export async function webSearch(q: string, page: number, log: (s: string) => void): Promise<string[]> {
  const providers: [string, () => Promise<string[] | null>][] = [
    ["Google", () => googleSearch(q, page)],
    ["Bing", () => bingSearch(q, page)],
    ["DuckDuckGo", () => ddgSearch(q, page)],
  ];
  for (const [name, fn] of providers) {
    try {
      const r = await fn();
      if (r === null) continue; // provider not configured
      const domains = r.map((u) => normalizeDomain(u)).filter((d): d is string => !!d && !isBlockedDomain(d));
      if (domains.length) return domains;
      log(`${name}: no usable results for “${q}”`);
    } catch (e) {
      log(`${name} failed (${e instanceof Error ? e.message : "error"})`);
    }
  }
  return [];
}

type Campaign = typeof campaigns.$inferSelect;

const PAGES = 3;

/** Deterministic list of (query, page) pairs for a campaign, so the cursor can walk through it without repeating. */
export function queryPlan(c: Campaign): { q: string; page: number }[] {
  const base = [...(c.strategy?.searchQueries ?? [])];
  if (!base.length) base.push(c.target.replace(/\s+/g, " ").slice(0, 100));
  const regions = c.regions
    .split(/[,;\n]+/)
    .map((r) => r.trim())
    .filter(Boolean)
    .slice(0, 6);
  const queries: string[] = [];
  for (const q of base) {
    queries.push(q);
    for (const r of regions) queries.push(`${q} ${r}`);
  }
  const plan: { q: string; page: number }[] = [];
  for (let page = 0; page < PAGES; page++) for (const q of queries) plan.push({ q, page });
  return plan;
}

export async function filterUnknown(campaignId: number, domains: string[]): Promise<string[]> {
  const uniq = [...new Set(domains)];
  if (!uniq.length) return [];
  const [a, b] = await Promise.all([
    db.select({ d: leads.domain }).from(leads).where(and(eq(leads.campaignId, campaignId), inArray(leads.domain, uniq))),
    db.select({ d: seenDomains.domain }).from(seenDomains).where(and(eq(seenDomains.campaignId, campaignId), inArray(seenDomains.domain, uniq))),
  ]);
  const known = new Set([...a.map((x) => x.d), ...b.map((x) => x.d)]);
  return uniq.filter((d) => !known.has(d));
}

export async function markSeen(campaignId: number, domain: string, reason: string) {
  await db.insert(seenDomains).values({ campaignId, domain, reason }).onConflictDoNothing();
}

/**
 * Walks the campaign's query plan starting at `cursor` until `want` brand-new domains are found
 * (or `maxQueries` searches were made). Returns the domains and the next cursor position.
 */
export async function discoverDomains(opts: {
  campaign: Campaign;
  want: number;
  cursor: number;
  maxQueries?: number;
  log: (s: string) => void;
  shouldStop?: () => Promise<boolean>;
}): Promise<{ domains: string[]; cursor: number; searches: number }> {
  const plan = queryPlan(opts.campaign);
  const found = new Set<string>();
  let cursor = opts.cursor % plan.length;
  let searches = 0;
  const maxQ = opts.maxQueries ?? 10;
  let failures = 0;
  while (found.size < opts.want && searches < maxQ && failures < 3) {
    if (opts.shouldStop && (await opts.shouldStop())) break;
    const { q, page } = plan[cursor];
    cursor = (cursor + 1) % plan.length;
    searches++;
    const raw = await webSearch(q, page, opts.log);
    if (!raw.length) {
      failures++;
      await sleep(1500);
      continue;
    }
    const fresh = await filterUnknown(opts.campaign.id, raw);
    fresh.forEach((d) => found.add(d));
    opts.log(`Searched “${q}” (p${page + 1}) — ${raw.length} results, ${fresh.length} new`);
    await sleep(1200 + Math.random() * 800);
  }
  return { domains: [...found].slice(0, Math.max(opts.want, 1) * 2), cursor, searches };
}
