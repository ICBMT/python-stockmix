import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { db } from "@/db";
import { leads, messages } from "@/db/schema";
import { fail, handle, ok, type Ctx } from "@/lib/http";

export const dynamic = "force-dynamic";

const PIPELINES = ["new", "shortlisted", "contacted", "replied", "won", "archived"];

export const GET = handle(async (_req: NextRequest, { params }: Ctx) => {
  const id = Number((await params).id);
  const [lead] = await db.select().from(leads).where(eq(leads.id, id));
  if (!lead) return fail("Not found", 404);
  const msgs = await db.select().from(messages).where(eq(messages.leadId, id));
  return ok({ lead, messages: msgs });
});

export const PATCH = handle(async (req: NextRequest, { params }: Ctx) => {
  const id = Number((await params).id);
  const body = (await req.json()) as { pipeline?: string; notes?: string; emails?: string[] };
  const patch: Partial<typeof leads.$inferInsert> = {};
  if (body.pipeline) {
    if (!PIPELINES.includes(body.pipeline)) return fail("Invalid pipeline stage");
    patch.pipeline = body.pipeline;
  }
  if (typeof body.notes === "string") patch.notes = body.notes.slice(0, 4000);
  if (Array.isArray(body.emails)) patch.emails = body.emails.map((e) => e.trim().toLowerCase()).filter(Boolean).slice(0, 10);
  if (!Object.keys(patch).length) return fail("Nothing to update");
  const [row] = await db.update(leads).set(patch).where(eq(leads.id, id)).returning();
  return row ? ok(row) : fail("Not found", 404);
});

export const DELETE = handle(async (_req: NextRequest, { params }: Ctx) => {
  await db.delete(leads).where(eq(leads.id, Number((await params).id)));
  return ok({ ok: true });
});
