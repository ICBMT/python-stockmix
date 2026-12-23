import type { Strategy, StockSignal, SampleProduct, LeadSignals, campaigns } from "@/db/schema";
import { generateWithPool, parseJsonLoose } from "./gemini";
import { safeFetch } from "./net";
import { getSetting } from "./settings";
import { STOP } from "./text";

type Campaign = typeof campaigns.$inferSelect;

export type ScanResult = {
  domain: string;
  status: "scanned" | "unreachable" | "error";
  error?: string;
  name: string | null;
  description: string | null;
  category: string | null;
  summary: string | null;
  fit: number;
  fitReason: string | null;
  hooks: string[];
  qualified: boolean;
  leadScore: number;
  emails: string[];
  phones: string[];
  socials: Record<string, string>;
  signals: LeadSignals;
  aiUsed: boolean;
};

type ShopifyProduct = {
  title?: string;
  handle?: string;
  product_type?: string;
  tags?: string[] | string;
  variants?: { available?: boolean; price?: string }[];
  images?: { src?: string }[];
};

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi;
const EMAIL_ONE = /^[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/i;
const JUNK_EMAIL =
  /(\.(png|jpe?g|gif|svg|webp|avif|css|js|woff2?|ico)$|sentry|wixpress|example\.|yourdomain|domain\.com|your-?email|email\.com$|shopify\.com|myshopify|u003e|noreply|no-reply|donotreply|do-not-reply|@2x|@3x|klaviyo|mailchimp|gorgias|zendesk|hotjar|cloudflare|squarespace|wix\.com|godaddy|privacy@|abuse@|postmaster@|webmaster@)/i;

function decodeEntities(s: string) {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function safeDecode(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function meta(html: string, prop: string): string | null {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*content=["']([^"']*)["']`, "i");
  const re2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${prop}["']`, "i");
  const m = html.match(re) ?? html.match(re2);
  return m ? decodeEntities(m[1]).trim() || null : null;
}

export function extractEmails(html: string, domain: string): string[] {
  const found = new Set<string>();
  const decoded = html
    .replace(/&#64;|&commat;|%40/gi, "@")
    .replace(/\s*[\[(]\s*at\s*[\])]\s*/gi, "@")
    .replace(/\s*[\[(]\s*dot\s*[\])]\s*/gi, ".");
  for (const m of decoded.matchAll(/mailto:([^"'?\s>]+)/gi)) {
    const e = safeDecode(m[1]).toLowerCase().trim();
    if (EMAIL_ONE.test(e)) found.add(e);
  }
  for (const m of decoded.matchAll(EMAIL_RE)) found.add(m[0].toLowerCase());
  const root = domain.split(".").slice(-2).join(".");
  const list = [...found].filter((e) => !JUNK_EMAIL.test(e) && e.length < 80);
  // Prefer the store's own domain; keep third-party addresses (gmail etc.) only if nothing better exists.
  const own = list.filter((e) => e.endsWith(`@${domain}`) || e.endsWith(`.${root}`) || e.endsWith(`@${root}`));
  return (own.length ? [...own, ...list.filter((e) => !own.includes(e))] : list).slice(0, 6);
}

function extractPhones(html: string): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(/href=["']tel:([^"']+)["']/gi)) {
    const p = decodeURIComponent(m[1]).replace(/\s+/g, " ").trim();
    if (p.replace(/\D/g, "").length >= 7) out.add(p);
  }
  return [...out].slice(0, 3);
}

function extractSocials(html: string): Record<string, string> {
  const rules: Record<string, RegExp> = {
    instagram: /https?:\/\/(?:www\.)?instagram\.com\/([a-z0-9._]+)/i,
    facebook: /https?:\/\/(?:www\.)?facebook\.com\/([a-z0-9.\-_]+)/i,
    tiktok: /https?:\/\/(?:www\.)?tiktok\.com\/(@[a-z0-9._]+)/i,
    twitter: /https?:\/\/(?:www\.)?(?:twitter|x)\.com\/([a-z0-9_]+)/i,
    pinterest: /https?:\/\/(?:www\.)?pinterest\.[a-z.]+\/([a-z0-9_]+)/i,
    youtube: /https?:\/\/(?:www\.)?youtube\.com\/((?:@|c\/|channel\/|user\/)[a-z0-9._\-]+)/i,
  };
  const skip = new Set(["sharer", "share", "intent", "p", "explore", "tr", "dialog", "plugins", "shopify"]);
  const out: Record<string, string> = {};
  for (const [k, re] of Object.entries(rules)) {
    const m = html.match(re);
    if (m && !skip.has(m[1].toLowerCase())) out[k] = m[0];
  }
  return out;
}

async function getProducts(domain: string): Promise<{ products: ShopifyProduct[]; shopify: boolean; error?: string }> {
  const all: ShopifyProduct[] = [];
  for (let page = 1; page <= 4; page++) {
    const res = await safeFetch(`https://${domain}/products.json?limit=250&page=${page}`, {
      timeoutMs: 15000,
      headers: { Accept: "application/json" },
    });
    const body = res.text.trimStart();
    if (!res.ok || !body.startsWith("{")) {
      if (page === 1) return { products: [], shopify: false, error: `HTTP ${res.status}` };
      break;
    }
    let data: { products?: ShopifyProduct[] };
    try {
      data = JSON.parse(body);
    } catch {
      if (page === 1) return { products: [], shopify: false, error: "Invalid JSON" };
      break;
    }
    if (!Array.isArray(data.products)) return { products: all, shopify: page > 1 };
    all.push(...data.products);
    if (data.products.length < 250) break;
  }
  return { products: all, shopify: true };
}


/** Plain visible text of an HTML page (scripts, styles and tags removed). */
export function visibleText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function stockSignal(domain: string): Promise<StockSignal> {
  const empty: StockSignal = { isShopify: false, total: 0, soldOut: 0, available: 0, soldOutPct: 0, isMixed: false, samples: [] };
  const { products, shopify } = await getProducts(domain);
  if (!shopify) return empty;
  const parsed = products.map((p) => {
    const variants = p.variants ?? [];
    return { p, available: variants.some((v) => v.available), price: variants[0]?.price ?? null };
  });
  const soldOut = parsed.filter((x) => !x.available);
  const avail = parsed.filter((x) => x.available);
  const total = parsed.length;
  const soldOutPct = total ? Math.round((soldOut.length / total) * 100) : 0;
  const toSample = (x: (typeof parsed)[number]): SampleProduct => ({
    title: x.p.title ?? "Untitled",
    handle: x.p.handle ?? "",
    image: x.p.images?.[0]?.src ?? null,
    price: x.price,
    available: x.available,
  });
  return {
    isShopify: true,
    total,
    soldOut: soldOut.length,
    available: avail.length,
    soldOutPct,
    // a real "mixed stock" problem: several sold-out items sitting among in-stock ones (not a single stray product)
    isMixed: avail.length > 0 && soldOut.length >= 3 && soldOutPct >= 2,
    samples: [...soldOut.slice(0, 6).map(toSample), ...avail.slice(0, 3).map(toSample)],
  };
}

/* ---------------- qualification ---------------- */

let nextAiAt = 0;
/** Keeps AI calls spaced out so free-tier Gemini keys aren't exhausted by parallel scans. */
async function aiSlot() {
  const now = Date.now();
  const at = Math.max(now, nextAiAt);
  nextAiAt = at + 1800;
  if (at > now) await new Promise((r) => setTimeout(r, at - now));
}


function heuristicFit(text: string, campaign: Campaign): { fit: number; reason: string } {
  const strat = campaign.strategy;
  const words = new Set<string>();
  for (const k of strat?.keywords ?? []) words.add(k.toLowerCase());
  for (const w of campaign.target.toLowerCase().match(/[a-z][a-z-]{3,}/g) ?? []) if (!STOP.has(w)) words.add(w);
  const hay = text.toLowerCase();
  const list = [...words].slice(0, 40);
  const hits = list.filter((w) => hay.includes(w));
  const flags = (strat?.redFlags ?? []).filter((r) => r.length > 3 && hay.includes(r.toLowerCase()));
  let fit = hits.length ? Math.min(85, 25 + hits.length * 10) : 5;
  if (flags.length) fit = Math.min(fit, 20);
  return { fit, reason: hits.length ? `Keyword match (${hits.slice(0, 5).join(", ")}) — AI was unavailable` : "No keyword match — AI was unavailable" };
}

type Verdict = { fit: number; reason: string; name?: string; category?: string; summary?: string; hooks?: string[] };

async function qualify(
  campaign: Campaign,
  domain: string,
  page: { title: string; description: string; text: string },
  stock: StockSignal | null,
  model: string,
): Promise<{ v: Verdict; ai: boolean }> {
  const strat: Strategy | null = campaign.strategy;
  const prompt = `You are the lead-qualification step of an autonomous marketing agent. Judge how well ONE website matches the campaign target.

CAMPAIGN
- Who we want to reach: ${campaign.target}
- What we are promoting: ${campaign.offer}
${strat?.idealCustomer ? `- Ideal customer profile: ${strat.idealCustomer}\n` : ""}${strat?.keywords?.length ? `- Relevant keywords: ${strat.keywords.join(", ")}\n` : ""}${strat?.redFlags?.length ? `- Disqualifiers: ${strat.redFlags.join("; ")}\n` : ""}${campaign.regions ? `- Preferred regions: ${campaign.regions}\n` : ""}
WEBSITE ${domain}
- Title: ${page.title || "n/a"}
- Meta description: ${page.description || "n/a"}
- Page text (excerpt): ${page.text.slice(0, 3800) || "n/a"}
${stock ? `- Shopify catalog: ${stock.isShopify ? `${stock.soldOut} of ${stock.total} products sold out (${stock.soldOutPct}%), ${stock.available} available` : "not a Shopify store"}\n` : ""}
RULES
- Use ONLY the information above. Never invent facts.
- fit is 0-100. 70+ only if the site clearly belongs to the target audience AND would plausibly benefit from the offer. Marketplaces, directories, news/blog sites, agencies serving others, and big enterprises that are clearly not the target score under 25.
- "hooks" are up to 3 short, specific, verifiable details from the page (a product, a claim, a location, a recent launch) that a human could mention to personalise an email.

Return ONLY JSON: {"fit": number, "reason": string (max 140 chars), "name": string (business name), "category": string (2-4 words), "summary": string (one sentence on what they do), "hooks": string[]}`;
  try {
    await aiSlot();
    const { text } = await generateWithPool(prompt, model, true, "low");
    const p = parseJsonLoose<Partial<Verdict>>(text);
    const fit = Math.max(0, Math.min(100, Math.round(Number(p.fit))));
    if (!Number.isFinite(fit)) throw new Error("bad fit");
    return {
      ai: true,
      v: {
        fit,
        reason: String(p.reason ?? "").slice(0, 200),
        name: typeof p.name === "string" ? p.name.slice(0, 120) : undefined,
        category: typeof p.category === "string" ? p.category.slice(0, 60) : undefined,
        summary: typeof p.summary === "string" ? p.summary.slice(0, 300) : undefined,
        hooks: Array.isArray(p.hooks) ? p.hooks.filter((h): h is string => typeof h === "string").map((h) => h.slice(0, 160)).slice(0, 3) : [],
      },
    };
  } catch {
    const h = heuristicFit(`${page.title} ${page.description} ${page.text}`, campaign);
    return { ai: false, v: { fit: h.fit, reason: h.reason, hooks: [] } };
  }
}

const CONTACT_LINK = /href=["']([^"'#]*(?:contact|about|team|impressum|support)[^"'#]*)["']/gi;

export async function scanLead(domain: string, campaign: Campaign): Promise<ScanResult> {
  const base: ScanResult = {
    domain,
    status: "error",
    name: null,
    description: null,
    category: null,
    summary: null,
    fit: 0,
    fitReason: null,
    hooks: [],
    qualified: false,
    leadScore: 0,
    emails: [],
    phones: [],
    socials: {},
    signals: {},
    aiUsed: false,
  };
  try {
    let home;
    try {
      home = await safeFetch(`https://${domain}/`, { timeoutMs: 14000, maxBytes: 2_000_000 });
    } catch (e) {
      return { ...base, status: "unreachable", error: e instanceof Error ? e.message : "Site unreachable" };
    }
    if (!home.text || home.status >= 500 || (home.status >= 400 && home.text.length < 400)) {
      return { ...base, status: "unreachable", error: `HTTP ${home.status}` };
    }
    if (!/html|text/i.test(home.contentType) && !home.text.trimStart().startsWith("<")) {
      return { ...base, status: "unreachable", error: "Not a web page" };
    }

    const title = decodeEntities(home.text.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] ?? "").trim();
    const siteName = meta(home.text, "og:site_name") || title.split(/[|\u2013\u2014\-:]/)[0].trim() || null;
    const description = meta(home.text, "og:description") ?? meta(home.text, "description") ?? "";
    let text = visibleText(home.text);
    let socials = extractSocials(home.text);
    const emails = new Set<string>(extractEmails(home.text, domain));
    const phones = new Set<string>(extractPhones(home.text));

    // contact / about pages: links found on the homepage first, then common paths
    const origin = new URL(home.url).origin;
    const candidates = new Set<string>();
    for (const m of home.text.matchAll(CONTACT_LINK)) {
      try {
        const u = new URL(decodeEntities(m[1]), home.url);
        if (u.origin === origin && !/\.(jpg|png|pdf|css|js)$/i.test(u.pathname)) candidates.add(u.pathname);
      } catch {
        /* ignore */
      }
    }
    for (const p of ["/contact", "/pages/contact", "/contact-us", "/pages/contact-us", "/about", "/pages/about-us", "/about-us"]) candidates.add(p);
    let fetched = 0;
    for (const path of candidates) {
      if (fetched >= 4 || (emails.size >= 2 && fetched >= 2)) break;
      try {
        const r = await safeFetch(`${origin}${path}`, { timeoutMs: 9000, maxBytes: 1_200_000 });
        if (!r.ok) continue;
        fetched++;
        extractEmails(r.text, domain).forEach((e) => emails.add(e));
        extractPhones(r.text).forEach((p) => phones.add(p));
        socials = { ...extractSocials(r.text), ...socials };
        if (/about|team/i.test(path)) text += ` ${visibleText(r.text).slice(0, 1800)}`;
      } catch {
        /* optional page */
      }
    }

    const signals: LeadSignals = {};
    let stock: StockSignal | null = null;
    if (campaign.analyzers.includes("shopify_stock")) {
      try {
        stock = await stockSignal(domain);
      } catch {
        stock = null;
      }
      if (stock) signals.stock = stock;
    }

    const profile = await getSetting("profile");
    const { v, ai } = await qualify(campaign, domain, { title, description, text }, stock, profile.model);

    let fit = v.fit;
    let reason = v.reason;
    if (stock) {
      if (!stock.isShopify) {
        fit = Math.min(fit, 15);
        reason = "Not a Shopify storefront (stock analyzer needs one)";
      } else if (!stock.isMixed) {
        fit = Math.min(fit, 45);
        reason = `${reason ? `${reason} · ` : ""}Catalog isn't mixed-stock (${stock.soldOut}/${stock.total} sold out)`;
      }
    }
    const emailList = [...emails].slice(0, 6);
    const socialCount = Object.keys(socials).length;
    const leadScore = Math.min(100, Math.round(fit * 0.65) + (emailList.length ? 20 : 0) + (phones.size ? 3 : 0) + Math.min(7, socialCount * 2) + (stock?.isMixed ? 5 : 0));
    return {
      ...base,
      status: "scanned",
      name: v.name || siteName || domain,
      description: description ? description.slice(0, 400) : null,
      category: v.category ?? null,
      summary: v.summary ?? null,
      fit,
      fitReason: reason || null,
      hooks: v.hooks ?? [],
      qualified: fit >= campaign.minFit,
      leadScore,
      emails: emailList,
      phones: [...phones].slice(0, 3),
      socials,
      signals,
      aiUsed: ai,
    };
  } catch (e) {
    return { ...base, status: "error", error: e instanceof Error ? e.message : "Scan failed" };
  }
}
