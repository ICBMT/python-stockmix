import { and, eq, ne } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { db } from "@/db";
import { messages } from "@/db/schema";
import { fail, handle, ok, type Ctx } from "@/lib/http";

export const dynamic = "force-dynamic";

export const PATCH = handle(async (req: NextRequest, { params }: Ctx) => {
  const id = Number((await params).id);
  const b = (await req.json()) as { subject?: string; body?: string; toEmail?: string };
  const patch: Partial<typeof messages.$inferInsert> = {};
  if (typeof b.subject === "string") patch.subject = b.subject.slice(0, 200);
  if (typeof b.body === "string") patch.body = b.body.slice(0, 8000);
  if (typeof b.toEmail === "string") patch.toEmail = b.toEmail.trim().toLowerCase();
  if (!Object.keys(patch).length) return fail("Nothing to update");
  const [row] = await db
    .update(messages)
    .set({ ...patch, status: "draft", error: null })
    .where(and(eq(messages.id, id), ne(messages.status, "sent")))
    .returning();
  return row ? ok(row) : fail("Message not found or already sent", 404);
});

export const DELETE = handle(async (_req: NextRequest, { params }: Ctx) => {
  await db.delete(messages).where(and(eq(messages.id, Number((await params).id)), ne(messages.status, "sent")));
  return ok({ ok: true });
});
