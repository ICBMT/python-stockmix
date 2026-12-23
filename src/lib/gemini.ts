import { and, asc, eq, isNull, lte, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { apiKeys } from "@/db/schema";
import { authFailureHint, checkGoogleKey, normalizeGoogleKey } from "./google-key";
import { maskSecret } from "./settings";

const BASE = "https://generativelanguage.googleapis.com/v1beta";

/** Free-tier friendly models, tried in order after the user's chosen model. */
const FALLBACK_MODELS = ["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash", "gemini-flash-latest", "gemini-flash-lite-latest"];

export type GeminiErrorKind = "auth" | "quota" | "model" | "transient" | "network" | "other";

export class GeminiError extends Error {
  constructor(
    message: string,
    public status: number,
    public kind: GeminiErrorKind = "other",
    public retryAfterSec?: number,
    public daily = false,
  ) {
    super(message);
  }
}

function classify(status: number, message: string): GeminiErrorKind {
  if (status === 401 || status === 403) return "auth";
  if (status === 400 && /api key|api_key|key not valid|invalid.*key|authentication credentials|credentials/i.test(message)) return "auth";
  if (status === 429) return "quota";
  if (status === 404) return "model";
  if (status >= 500) return "transient";
  return "other";
}

async function callGenerate(key: string, model: string, prompt: string, json: boolean): Promise<string> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.8,
          ...(json ? { responseMimeType: "application/json" } : {}),
        },
      }),
      signal: AbortSignal.timeout(60000),
    });
  } catch (e) {
    throw new GeminiError(e instanceof Error ? `Network error: ${e.message}` : "Network error", 0, "network");
  }
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    let retry: number | undefined;
    let daily = false;
    try {
      const d = (await res.json()) as {
        error?: { message?: string; details?: { retryDelay?: string; violations?: { quotaId?: string }[] }[] };
      };
      if (d.error?.message) msg = d.error.message.slice(0, 240);
      for (const det of d.error?.details ?? []) {
        if (det.retryDelay) retry = parseFloat(det.retryDelay);
        if (det.violations?.some((v) => /PerDay/i.test(v.quotaId ?? ""))) daily = true;
      }
    } catch {
      /* ignore */
    }
    throw new GeminiError(msg, res.status, classify(res.status, msg), retry, daily);
  }
  const data = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
    promptFeedback?: { blockReason?: string };
  };
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
  if (!text.trim()) {
    throw new GeminiError(data.promptFeedback?.blockReason ? `Blocked: ${data.promptFeedback.blockReason}` : "Empty response", 502, "other");
  }
  return text;
}

export async function listModels(key: string): Promise<string[]> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/models?pageSize=200`, {
      headers: { "x-goog-api-key": key },
      signal: AbortSignal.timeout(20000),
    });
  } catch (e) {
    throw new GeminiError(e instanceof Error ? `Network error: ${e.message}` : "Network error", 0, "network");
  }
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const d = (await res.json()) as { error?: { message?: string } };
      if (d.error?.message) msg = d.error.message.slice(0, 240);
    } catch {
      /* ignore */
    }
    throw new GeminiError(msg, res.status, classify(res.status, msg));
  }
  const d = (await res.json()) as { models?: { name: string; supportedGenerationMethods?: string[] }[] };
  return (d.models ?? [])
    .filter((m) => m.supportedGenerationMethods?.includes("generateContent") && /gemini/.test(m.name))
    .map((m) => m.name.replace("models/", ""))
    .filter((n) => !/(embedding|vision|aqa|tts|image|live|audio|robotics|computer-use)/.test(n))
    .sort();
}

/**
 * "high" = writing outreach emails / strategies (the user is waiting on it, and a lost email is a lost lead).
 * "low"  = bulk work such as scoring scanned websites. Low-priority calls only use the *lite* models, so
 *          hunting (several campaigns at once!) can never use up the quota the email writer depends on.
 */
export type Priority = "high" | "low";

/** Lite models have their own free-tier quota buckets, separate from the regular flash models. */
const LOW_PRIORITY_MODELS = ["gemini-2.5-flash-lite", "gemini-2.0-flash-lite", "gemini-flash-lite-latest"];

function modelChain(model: string, priority: Priority = "high"): string[] {
  if (priority === "low") return LOW_PRIORITY_MODELS;
  return [...new Set([model, ...FALLBACK_MODELS].filter(Boolean))];
}

/**
 * Per key + model cool-downs, kept in memory. A rate-limited *model* is skipped for a while without
 * condemning the whole key (the same key can still talk to other models).
 */
const gl = globalThis as typeof globalThis & { __stockmixModelCool?: Map<string, number> };
const modelCool = (gl.__stockmixModelCool ??= new Map<string, number>());
const coolId = (keyId: string | number, model: string) => `${keyId}|${model}`;
const coolLeftMs = (keyId: string | number, model: string) => Math.max(0, (modelCool.get(coolId(keyId, model)) ?? 0) - Date.now());
const coolModel = (keyId: string | number, model: string, ms: number) => modelCool.set(coolId(keyId, model), Date.now() + ms);

/**
 * A key is "good" if Google authenticates it. We never reject a key just because a
 * generation was rate-limited or a model name was retired — those are temporary / fixable.
 */
export async function verifyKey(key: string, model: string): Promise<{ ok: boolean; error?: string; note?: string }> {
  try {
    await listModels(key);
  } catch (e) {
    const err = e instanceof GeminiError ? e : new GeminiError(String(e), 500);
    if (err.kind === "auth") return { ok: false, error: `Google rejected this key: ${err.message}${authFailureHint(key)}` };
    if (err.kind === "network") return { ok: false, error: err.message };
    // 429 / 5xx on the models list still means the key was understood.
    return { ok: true, note: `Key accepted (${err.message})` };
  }
  let lastNote = "";
  for (const m of modelChain(model).slice(0, 3)) {
    try {
      await callGenerate(key, m, "Reply with the single word OK.", false);
      return { ok: true, note: m === model ? undefined : `Works with ${m}` };
    } catch (e) {
      const err = e instanceof GeminiError ? e : new GeminiError(String(e), 500);
      if (err.kind === "auth") return { ok: false, error: `Google rejected this key: ${err.message}${authFailureHint(key)}` };
      lastNote = err.message;
    }
  }
  return { ok: true, note: `Key is valid but a test generation was limited: ${lastNote}` };
}

/**
 * The Gemini key from the environment, cleaned up (quotes / `KEY=` prefixes / whitespace are
 * a common `.env` and hosting-dashboard mistake). Works with both AIza… and AQ.… keys.
 */
export function envGeminiKey(): string {
  return normalizeGoogleKey(process.env.GEMINI_API_KEY ?? "");
}

export function parseKeyInput(lines: string): { label: string; key: string }[] {
  const out: { label: string; key: string }[] = [];
  let n = 0;
  for (const rawLine of lines.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.includes("|") ? line.split("|") : ["", line];
    const label = parts[0].trim();
    const tokens = parts
      .slice(1)
      .join("|")
      .split(/[\s,;]+/)
      .filter((t) => !/^export$/i.test(t))
      .map(normalizeGoogleKey)
      .filter(Boolean);
    for (const t of tokens) {
      n++;
      out.push({ label: label || `Key ${n}`, key: t });
    }
  }
  const seen = new Set<string>();
  return out.filter((e) => (seen.has(e.key) ? false : (seen.add(e.key), true))).slice(0, 200);
}

export async function addKeys(
  lines: string,
  model: string,
): Promise<{ added: number; rejected: { label: string; error: string }[]; notes: string[] }> {
  const entries = parseKeyInput(lines);
  let added = 0;
  const notes: string[] = [];
  const rejected: { label: string; error: string }[] = [];
  for (const e of entries) {
    const check = checkGoogleKey(e.key);
    if (!check.ok) {
      rejected.push({ label: e.label, error: check.error });
      continue;
    }
    const v = await verifyKey(e.key, model);
    if (!v.ok) {
      rejected.push({ label: e.label, error: v.error ?? "Rejected" });
      continue;
    }
    if (v.note) notes.push(`${e.label}: ${v.note}`);
    await db
      .insert(apiKeys)
      .values({ label: e.label, key: e.key, masked: maskSecret(e.key), status: "active" })
      .onConflictDoUpdate({
        target: apiKeys.key,
        set: { label: e.label, status: "active", cooldownUntil: null, lastError: null },
      });
    added++;
  }
  return { added, rejected, notes };
}

/** Re-tests every saved key (incl. those in cooldown / invalid) and revives those that pass. */
export async function retestAll(model: string) {
  const keys = await db.select().from(apiKeys);
  let passed = 0;
  for (const k of keys) {
    const v = await verifyKey(k.key, model);
    if (v.ok) {
      passed++;
      await db
        .update(apiKeys)
        .set({ status: "active", cooldownUntil: null, lastError: v.note ?? null })
        .where(eq(apiKeys.id, k.id));
    } else {
      await db
        .update(apiKeys)
        .set({
          lastError: v.error,
          status: /rejected this key/i.test(v.error ?? "") ? "invalid" : "cooldown",
          cooldownUntil: new Date(Date.now() + 5 * 60_000),
        })
        .where(eq(apiKeys.id, k.id));
    }
  }
  return { total: keys.length, passed };
}

/** Pulls the first JSON object out of a model reply, tolerating ```json fences and chatter. */
export function parseJsonLoose<T>(text: string): T {
  const cleaned = text.replace(/```(?:json)?/gi, "").trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const a = cleaned.indexOf("{");
    const b = cleaned.lastIndexOf("}");
    if (a >= 0 && b > a) return JSON.parse(cleaned.slice(a, b + 1)) as T;
    throw new Error("Gemini didn't return valid JSON");
  }
}

export async function hasUsableKey(): Promise<boolean> {
  if (envGeminiKey()) return true;
  const rows = await db
    .select({ id: apiKeys.id })
    .from(apiKeys)
    .where(and(sql`${apiKeys.status} <> 'invalid'`, or(isNull(apiKeys.cooldownUntil), lte(apiKeys.cooldownUntil, new Date()))))
    .limit(1);
  return rows.length > 0;
}

type KeyOutcome = { ok: { text: string; model: string } } | { err: GeminiError; quotaOnly: boolean; retryInSec?: number };

/**
 * Rotates through the saved pool (least recently used first). For each key it walks a chain
 * of free-tier models, so one exhausted model/quota doesn't block generation.
 * Quota errors are remembered per model; a key is only put into cooldown when a HIGH priority call
 * found every model of its chain exhausted.
 */
export async function generateWithPool(
  prompt: string,
  model: string,
  json = true,
  priority: Priority = "high",
): Promise<{ text: string; model: string }> {
  const envKey = envGeminiKey();
  const pool = await db
    .select()
    .from(apiKeys)
    .where(
      and(
        sql`${apiKeys.status} <> 'invalid'`,
        or(isNull(apiKeys.cooldownUntil), lte(apiKeys.cooldownUntil, new Date())),
      ),
    )
    .orderBy(asc(apiKeys.lastUsedAt));

  if (!pool.length && !envKey) {
    // keys exist but are all resting? then tell the caller when the first one is back
    const [next] = await db
      .select({ at: apiKeys.cooldownUntil })
      .from(apiKeys)
      .where(and(sql`${apiKeys.status} <> 'invalid'`, sql`${apiKeys.cooldownUntil} is not null`))
      .orderBy(asc(apiKeys.cooldownUntil))
      .limit(1);
    if (next?.at) {
      const secs = Math.max(5, Math.ceil((next.at.getTime() - Date.now()) / 1000));
      throw new GeminiError(`All Gemini keys are cooling down after rate limits (back in ~${Math.ceil(secs / 60)} min).`, 429, "quota", secs);
    }
    throw new GeminiError("No usable Gemini key — add one in Settings → AI writing (keys in cooldown come back automatically).", 0, "auth");
  }

  const chain = modelChain(model, priority);
  let lastErr = "";
  const kinds = new Set<GeminiErrorKind>();
  let soonest = Infinity;

  const tryKey = async (keyId: string | number, key: string): Promise<KeyOutcome> => {
    let worst: GeminiError | null = null;
    let quotaOnly = true;
    let soon = Infinity;
    for (const m of chain) {
      const left = coolLeftMs(keyId, m);
      if (left > 0) {
        soon = Math.min(soon, left);
        worst ??= new GeminiError(`${m} is rate-limited for another ${Math.ceil(left / 1000)}s`, 429, "quota", Math.ceil(left / 1000));
        continue;
      }
      for (const asJson of json ? [true, false] : [false]) {
        try {
          return { ok: { text: await callGenerate(key, m, prompt, asJson), model: m } };
        } catch (e) {
          const err = e instanceof GeminiError ? e : new GeminiError(String(e), 500);
          worst = err;
          if (err.kind === "auth") return { err, quotaOnly: false };
          if (err.kind === "other" && asJson) continue; // retry same model without JSON mode
          if (err.kind === "quota") {
            const secs = err.daily ? 3600 : Math.min(600, Math.max(45, Math.ceil(err.retryAfterSec ?? 60)));
            coolModel(keyId, m, secs * 1000);
            soon = Math.min(soon, secs * 1000);
          } else {
            quotaOnly = false;
            if (err.kind === "model") coolModel(keyId, m, 6 * 3600_000); // retired / unknown model name
            else if (err.kind === "transient" || err.kind === "network") coolModel(keyId, m, 15_000);
          }
          break; // next model
        }
      }
    }
    return {
      err: worst ?? new GeminiError("Generation failed", 502),
      quotaOnly: quotaOnly && worst?.kind === "quota",
      retryInSec: Number.isFinite(soon) ? Math.ceil(soon / 1000) : undefined,
    };
  };

  const note = (r: Extract<KeyOutcome, { err: GeminiError }>) => {
    lastErr = r.err.message;
    kinds.add(r.quotaOnly ? "quota" : r.err.kind);
    if (r.retryInSec !== undefined) soonest = Math.min(soonest, r.retryInSec);
  };

  for (const k of pool) {
    const r = await tryKey(k.id, k.key);
    if ("ok" in r) {
      await db
        .update(apiKeys)
        .set({ lastUsedAt: new Date(), uses: sql`${apiKeys.uses} + 1`, status: "active", lastError: null, cooldownUntil: null })
        .where(eq(apiKeys.id, k.id));
      return r.ok;
    }
    note(r);
    const patch: Partial<typeof apiKeys.$inferInsert> = { lastError: r.err.message };
    if (r.err.kind === "auth") patch.status = "invalid";
    else if (r.quotaOnly && priority === "high") {
      // every model of the full chain is exhausted for this key — let it rest until the first one recovers
      patch.status = "cooldown";
      patch.cooldownUntil = new Date(Date.now() + Math.max(30, r.retryInSec ?? 120) * 1000);
    }
    if (priority === "high") patch.lastUsedAt = new Date();
    await db.update(apiKeys).set(patch).where(eq(apiKeys.id, k.id));
  }

  if (envKey) {
    const r = await tryKey("env", envKey);
    if ("ok" in r) return r.ok;
    note(r);
  }
  // "quota" / "auth" / "transient" = Gemini as a whole can't help right now; "other" = this particular prompt failed.
  const kind: GeminiErrorKind = kinds.size === 1 && kinds.has("quota") ? "quota" : kinds.size === 1 && kinds.has("other") ? "other" : kinds.has("auth") && kinds.size === 1 ? "auth" : "transient";
  throw new GeminiError(lastErr || "All Gemini keys failed", 502, kind, Number.isFinite(soonest) ? soonest : undefined);
}
