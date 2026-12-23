import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { settings } from "@/db/schema";

export type BrevoSettings = {
  apiKey: string;
  senderName: string;
  senderEmail: string;
  replyTo: string;
  dailyCap: number;
  credits: number | null;
  creditsCheckedAt: string | null;
  verified: boolean;
  accountEmail: string | null;
  plan: string | null;
  senderActive: boolean | null;
};

export type ProfileSettings = {
  yourName: string;
  company: string;
  signature: string;
  optOutLine: string;
  model: string;
};

export type AutopilotSettings = {
  enabled: boolean;
  /** "send" = write with Gemini and send through Brevo. "draft" = hunt + write drafts only, you review & send. */
  mode: "send" | "draft";
  cycleMinutes: number;
  /** Candidate sites to scan per cycle. */
  scanPerCycle: number;
  /** Emails to send per cycle. */
  sendsPerCycle: number;
  /** Seconds to wait between two emails. */
  spacingSeconds: number;
  /** Only send hours (server-local, 0-23). Equal values = always. */
  windowStart: number;
  windowEnd: number;
  /** If true, never send the plain template — wait until Gemini can write it. */
  requireAi: boolean;
  /* ---- live state (written by the loops) ---- */
  /** What the hunting loop is doing right now. */
  phase: string | null;
  /** What the sending loop (runs independently of hunting) is doing right now. */
  sendPhase: string | null;
  /** Why the sender is currently idle / blocked (Gemini cooling down, daily cap, outside window…). */
  sendNote: string | null;
  lastSendAt: string | null;
  lastCycleAt: string | null;
  nextCycleAt: string | null;
  lastResult: string | null;
  cycles: number;
  totalScanned: number;
  totalFound: number;
  totalSent: number;
};

export type AuthSettings = { hash: string; salt: string };

export type SearchSettings = {
  googleKey: string;
  googleCx: string;
};

const brevoDefaults: BrevoSettings = {
  apiKey: "",
  senderName: "",
  senderEmail: "",
  replyTo: "",
  dailyCap: 20,
  credits: null,
  creditsCheckedAt: null,
  verified: false,
  accountEmail: null,
  plan: null,
  senderActive: null,
};

const profileDefaults: ProfileSettings = {
  yourName: "",
  company: "",
  signature: "",
  optOutLine: 'If this isn\'t relevant, just reply "no thanks" and I won\'t contact you again.',
  model: "gemini-2.5-flash",
};

const autopilotDefaults: AutopilotSettings = {
  enabled: false,
  mode: "draft",
  cycleMinutes: 15,
  scanPerCycle: 20,
  sendsPerCycle: 3,
  spacingSeconds: 45,
  windowStart: 8,
  windowEnd: 20,
  requireAi: true,
  phase: null,
  sendPhase: null,
  sendNote: null,
  lastSendAt: null,
  lastCycleAt: null,
  nextCycleAt: null,
  lastResult: null,
  cycles: 0,
  totalScanned: 0,
  totalFound: 0,
  totalSent: 0,
};

export const DEFAULTS = {
  brevo: brevoDefaults,
  profile: profileDefaults,
  autopilot: autopilotDefaults,
  search: { googleKey: "", googleCx: "" } as SearchSettings,
  auth: { hash: "", salt: "" } as AuthSettings,
};

export type SettingKey = keyof typeof DEFAULTS;

export async function getSetting<K extends SettingKey>(key: K): Promise<(typeof DEFAULTS)[K]> {
  const rows = await db.select().from(settings).where(eq(settings.key, key)).limit(1);
  return { ...DEFAULTS[key], ...(rows[0]?.value ?? {}) } as (typeof DEFAULTS)[K];
}

/**
 * Merges `value` into the stored setting with ONE atomic SQL statement (jsonb `||`).
 * The hunting loop and the sending loop both write the autopilot state at the same time, so a
 * read-modify-write here would let one silently overwrite the other's update.
 */
export async function setSetting<K extends SettingKey>(key: K, value: Partial<(typeof DEFAULTS)[K]>) {
  const defined = Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined));
  await db
    .insert(settings)
    .values({ key, value: defined })
    .onConflictDoUpdate({ target: settings.key, set: { value: sql`${settings.value} || ${JSON.stringify(defined)}::jsonb` } });
  return getSetting(key);
}

export function maskSecret(s: string): string {
  if (!s) return "";
  if (s.length <= 8) return "••••";
  return `${s.slice(0, 4)}••••••${s.slice(-4)}`;
}
