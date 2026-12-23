import { desc, eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { db } from "@/db";
import { suppression } from "@/db/schema";
import { fail, handle, ok } from "@/lib/http";

export const dynamic = "force-dynamic";

export const GET = handle(async () => ok(await db.select().from(suppression).orderBy(desc(suppression.createdAt))));

export const POST = handle(async (req: NextRequest) => {
  const b = (await req.json()) as { emails?: string; reason?: string };
  const list = (b.emails ?? "")
    .split(/[\s,;]+/)
    .map((e) => e.trim().toLowerCase())
    .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e));
  if (!list.length) return fail("Enter at least one valid email address");
  await db
    .insert(suppression)
    .values(list.map((email) => ({ email, reason: b.reason?.slice(0, 200) || "Added manually" })))
    .onConflictDoNothing();
  return ok(await db.select().from(suppression).orderBy(desc(suppression.createdAt)));
});

export const DELETE = handle(async (req: NextRequest) => {
  const id = Number(req.nextUrl.searchParams.get("id"));
  await db.delete(suppression).where(eq(suppression.id, id));
  return ok({ ok: true });
});
