import { and, eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { db } from "@/db";
import { jobs } from "@/db/schema";
import { handle, ok, type Ctx } from "@/lib/http";

export const dynamic = "force-dynamic";

export const POST = handle(async (_req: NextRequest, { params }: Ctx) => {
  await db
    .update(jobs)
    .set({ status: "stopping" })
    .where(and(eq(jobs.id, Number((await params).id)), eq(jobs.status, "running")));
  return ok({ ok: true });
});
