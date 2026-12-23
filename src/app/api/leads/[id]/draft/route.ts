import type { NextRequest } from "next/server";
import { fail, handle, ok, type Ctx } from "@/lib/http";
import { composeDraft } from "@/lib/outreach";

export const dynamic = "force-dynamic";
export const maxDuration = 90;

export const POST = handle(async (req: NextRequest, { params }: Ctx) => {
  const id = Number((await params).id);
  const body = (await req.json().catch(() => ({}))) as { useAi?: boolean };
  try {
    return ok(await composeDraft(id, { useAi: body.useAi }));
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Could not draft", 400);
  }
});
