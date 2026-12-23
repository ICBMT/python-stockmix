import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { db } from "@/db";
import { jobs } from "@/db/schema";
import { fail, handle, ok, type Ctx } from "@/lib/http";

export const dynamic = "force-dynamic";

export const GET = handle(async (_req: NextRequest, { params }: Ctx) => {
  const [job] = await db.select().from(jobs).where(eq(jobs.id, Number((await params).id)));
  return job ? ok(job) : fail("Not found", 404);
});
