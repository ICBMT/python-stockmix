import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { db } from "@/db";
import { campaigns } from "@/db/schema";
import { autopilotSnapshot, disableAutopilot, enableAutopilot, runNow } from "@/lib/autopilot";
import { fail, handle, ok } from "@/lib/http";
import { getSetting, setSetting, type AutopilotSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export const GET = handle(async () => ok(await autopilotSnapshot()));

const num = (v: unknown, min: number, max: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : undefined;

function clean(input: Partial<AutopilotSettings> | undefined): Partial<AutopilotSettings> {
  const s = input ?? {};
  const patch: Partial<AutopilotSettings> = {
    cycleMinutes: num(s.cycleMinutes, 2, 360),
    scanPerCycle: num(s.scanPerCycle, 3, 60),
    sendsPerCycle: num(s.sendsPerCycle, 1, 50),
    spacingSeconds: num(s.spacingSeconds, 10, 900),
    windowStart: num(s.windowStart, 0, 23),
    windowEnd: num(s.windowEnd, 0, 23),
  };
  if (s.mode === "send" || s.mode === "draft") patch.mode = s.mode;
  if (typeof s.requireAi === "boolean") patch.requireAi = s.requireAi;
  return patch;
}

export const POST = handle(async (req: NextRequest) => {
  const b = (await req.json().catch(() => ({}))) as { action?: string; settings?: Partial<AutopilotSettings>; confirm?: boolean };
  const patch = clean(b.settings);

  if (b.action === "save") {
    await setSetting("autopilot", patch);
  } else if (b.action === "start") {
    const cur = await getSetting("autopilot");
    const mode = patch.mode ?? cur.mode;
    if (!cur.enabled && !b.confirm && mode === "send") {
      return fail("Please confirm that emails will be sent without individual review.");
    }
    const active = await db.select({ id: campaigns.id }).from(campaigns).where(eq(campaigns.status, "active")).limit(1);
    if (!active.length) return fail("Activate at least one campaign first — the autopilot works on active campaigns.");
    const brevo = await getSetting("brevo");
    if (mode === "send" && (!brevo.apiKey || !brevo.senderEmail)) {
      return fail('Add your Brevo key and verified sender first (Settings → Email delivery), or switch to "Drafts only".');
    }
    await enableAutopilot(patch);
  } else if (b.action === "stop") {
    await disableAutopilot();
  } else if (b.action === "run") {
    const cur = await getSetting("autopilot");
    if (cur.enabled) {
      // wake the loop immediately instead of waiting for the next slot
      await setSetting("autopilot", { nextCycleAt: null });
      void runNow();
    } else {
      return fail("Start the autopilot first — it runs cycles continuously while the app is running.");
    }
  } else {
    return fail("Unknown action");
  }
  return ok(await autopilotSnapshot());
});
