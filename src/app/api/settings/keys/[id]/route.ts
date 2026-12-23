import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { db } from "@/db";
import { apiKeys } from "@/db/schema";
import { handle, ok, type Ctx } from "@/lib/http";

export const dynamic = "force-dynamic";

export const DELETE = handle(async (_req: NextRequest, { params }: Ctx) => {
  await db.delete(apiKeys).where(eq(apiKeys.id, Number((await params).id)));
  return ok({ ok: true });
});
