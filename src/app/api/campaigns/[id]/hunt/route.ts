import type { NextRequest } from "next/server";
import { fail, handle, ok, type Ctx } from "@/lib/http";
import { startHunt, type HuntParams } from "@/lib/jobs";
import { parseTargets } from "@/lib/net";

export const dynamic = "force-dynamic";

export const POST = handle(async (req: NextRequest, { params }: Ctx) => {
  const campaignId = Number((await params).id);
  const b = (await req.json()) as { mode?: string; targets?: string; limit?: number };
  let p: HuntParams;
  if (b.mode === "urls") {
    const targets = parseTargets(b.targets ?? "").slice(0, 300);
    if (!targets.length) return fail("Paste at least one valid domain or URL");
    p = { campaignId, mode: "urls", targets };
  } else if (b.mode === "discover") {
    p = { campaignId, mode: "discover", limit: Math.min(100, Math.max(5, Number(b.limit) || 30)) };
  } else return fail("Unknown mode");
  return ok(await startHunt(p), 201);
});
