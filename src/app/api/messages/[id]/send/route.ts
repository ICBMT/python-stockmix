import type { NextRequest } from "next/server";
import { fail, handle, ok, type Ctx } from "@/lib/http";
import { sendMessage } from "@/lib/outreach";

export const dynamic = "force-dynamic";

export const POST = handle(async (_req: NextRequest, { params }: Ctx) => {
  try {
    const providerId = await sendMessage(Number((await params).id));
    return ok({ ok: true, providerId });
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Send failed", 400);
  }
});
