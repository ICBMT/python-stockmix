import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import {
  SESSION_COOKIE,
  authConfigured,
  checkPassword,
  clearThrottle,
  createSession,
  destroySession,
  isAuthed,
  setupPassword,
  throttled,
} from "@/lib/auth";
import { fail, handle } from "@/lib/http";

export const dynamic = "force-dynamic";

export const GET = handle(
  async () => NextResponse.json({ configured: await authConfigured(), authed: await isAuthed() }),
  { public: true },
);

export const POST = handle(
  async (req: NextRequest) => {
    const b = (await req.json().catch(() => ({}))) as { action?: string; password?: string };
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
    const secure = (req.headers.get("x-forwarded-proto") ?? req.nextUrl.protocol.replace(":", "")) === "https";

    if (b.action === "logout") {
      await destroySession(req.cookies.get(SESSION_COOKIE)?.value);
      const res = NextResponse.json({ ok: true });
      res.cookies.delete(SESSION_COOKIE);
      return res;
    }

    const password = b.password ?? "";
    if (throttled(ip)) return fail("Too many attempts — try again in a few minutes.", 429);

    if (b.action === "setup") {
      await setupPassword(password);
    } else if (!(await checkPassword(password))) {
      return fail("Wrong password", 401);
    }
    clearThrottle(ip);
    const { token, maxAge } = await createSession();
    const res = NextResponse.json({ ok: true });
    res.cookies.set(SESSION_COOKIE, token, { httpOnly: true, sameSite: "lax", secure, path: "/", maxAge });
    return res;
  },
  { public: true },
);
