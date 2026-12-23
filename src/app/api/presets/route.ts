import { handle, ok } from "@/lib/http";
import { PRESETS } from "@/lib/presets";

export const dynamic = "force-dynamic";

export const GET = handle(async () => ok(PRESETS));
