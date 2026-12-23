import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { eq, lt } from "drizzle-orm";
import { cookies } from "next/headers";
import { db } from "@/db";
import { sessions } from "@/db/schema";
import { getSetting, setSetting } from "./settings";

export const SESSION_COOKIE = "sm_session";
const SESSION_DAYS = 30;

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** ADMIN_PASSWORD (env) always wins; otherwise the password chosen on first visit is used. */
export async function authConfigured(): Promise<boolean> {
  if (process.env.ADMIN_PASSWORD) return true;
  return !!(await getSetting("auth")).hash;
}

export async function setupPassword(password: string) {
  if (await authConfigured()) throw new Error("A password is already set");
  if (password.length < 8) throw new Error("Use at least 8 characters");
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  await setSetting("auth", { hash, salt });
}

export async function checkPassword(password: string): Promise<boolean> {
  const env = process.env.ADMIN_PASSWORD;
  if (env) return safeEqual(password, env);
  const a = await getSetting("auth");
  if (!a.hash) return false;
  return safeEqual(scryptSync(password, a.salt, 64).toString("hex"), a.hash);
}

export async function createSession(): Promise<{ token: string; maxAge: number }> {
  const token = randomBytes(32).toString("hex");
  const maxAge = SESSION_DAYS * 86400;
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date())).catch(() => {});
  await db.insert(sessions).values({ tokenHash: sha(token), expiresAt: new Date(Date.now() + maxAge * 1000) });
  return { token, maxAge };
}

export async function destroySession(token: string | undefined) {
  if (token) await db.delete(sessions).where(eq(sessions.tokenHash, sha(token)));
}

export async function isAuthed(): Promise<boolean> {
  try {
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    if (!token) return false;
    const [row] = await db.select().from(sessions).where(eq(sessions.tokenHash, sha(token))).limit(1);
    return !!row && row.expiresAt.getTime() > Date.now();
  } catch {
    return false;
  }
}

/* naive in-memory throttle for login attempts */
const attempts = new Map<string, { n: number; first: number }>();
export function throttled(ip: string): boolean {
  const now = Date.now();
  const a = attempts.get(ip);
  if (!a || now - a.first > 10 * 60_000) {
    attempts.set(ip, { n: 1, first: now });
    return false;
  }
  a.n++;
  return a.n > 10;
}
export function clearThrottle(ip: string) {
  attempts.delete(ip);
}
