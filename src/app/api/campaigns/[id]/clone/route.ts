import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { db } from "@/db";
import { campaigns } from "@/db/schema";
import { logEvent } from "@/lib/agent";
import { fail, handle, ok, type Ctx } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Duplicates a campaign's brief and playbook as a fresh draft — handy for running the same pitch in another niche or region. */
export const POST = handle(async (_req: NextRequest, { params }: Ctx) => {
  const id = Number((await params).id);
  const [src] = await db.select().from(campaigns).where(eq(campaigns.id, id));
  if (!src) return fail("Campaign not found", 404);
  const { id: _id, createdAt: _c, lastHuntAt: _l, ...rest } = src;
  void _id;
  void _c;
  void _l;
  const [row] = await db
    .insert(campaigns)
    .values({ ...rest, name: `${src.name} (copy)`.slice(0, 80), status: "draft", cursor: {} })
    .returning();
  await logEvent(row.id, "info", `Cloned from “${src.name}” — adjust the brief, then launch`);
  return ok({ campaign: row }, 201);
});
