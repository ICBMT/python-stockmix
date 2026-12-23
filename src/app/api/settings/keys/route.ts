import { asc } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { db } from "@/db";
import { apiKeys } from "@/db/schema";
import { fail, handle, ok } from "@/lib/http";
import { addKeys, envGeminiKey, listModels, parseKeyInput } from "@/lib/gemini";
import { checkGoogleKey } from "@/lib/google-key";
import { getSetting } from "@/lib/settings";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

async function list() {
  const rows = await db.select().from(apiKeys).orderBy(asc(apiKeys.id));
  return rows.map(({ key: _k, ...rest }) => {
    void _k;
    return rest;
  });
}

export const GET = handle(async () => ok({ keys: await list(), envFallback: !!envGeminiKey() }));

export const POST = handle(async (req: NextRequest) => {
  const b = (await req.json()) as { keys?: string; model?: string; action?: string };
  const profile = await getSetting("profile");
  const model = b.model || profile.model;
  if (b.action === "models") {
    const first = parseKeyInput(b.keys ?? "")[0];
    if (!first) return fail("Paste a key first");
    const check = checkGoogleKey(first.key);
    if (!check.ok) return fail(check.error);
    try {
      return ok({ models: await listModels(check.key) });
    } catch (e) {
      return fail(e instanceof Error ? e.message : "Could not list models");
    }
  }
  if (!b.keys?.trim()) return fail("Paste at least one key");
  const result = await addKeys(b.keys, model);
  return ok({ ...result, keys: await list() });
});
