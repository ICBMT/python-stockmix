import { asc } from "drizzle-orm";
import { db } from "@/db";
import { apiKeys } from "@/db/schema";
import { handle, ok } from "@/lib/http";
import { retestAll } from "@/lib/gemini";
import { getSetting } from "@/lib/settings";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export const POST = handle(async () => {
  const profile = await getSetting("profile");
  const result = await retestAll(profile.model);
  const rows = await db.select().from(apiKeys).orderBy(asc(apiKeys.id));
  return ok({ ...result, keys: rows.map(({ key: _k, ...r }) => (void _k, r)) });
});
