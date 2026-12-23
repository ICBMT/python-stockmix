import type { NextRequest } from "next/server";
import { regenerateStrategy } from "@/lib/agent";
import { handle, ok, type Ctx } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export const POST = handle(async (_req: NextRequest, { params }: Ctx) => ok(await regenerateStrategy(Number((await params).id))));
