import type { NextRequest } from "next/server";
import { fail, handle, ok } from "@/lib/http";
import { refreshBrevo } from "@/lib/brevo";
import { normalizeGoogleKey } from "@/lib/google-key";
import { getSetting, maskSecret, setSetting, type BrevoSettings, type ProfileSettings, type SearchSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

async function snapshot() {
  const [brevo, profile, search] = await Promise.all([getSetting("brevo"), getSetting("profile"), getSetting("search")]);
  return {
    brevo: { ...brevo, apiKey: "", apiKeyMasked: maskSecret(brevo.apiKey), hasKey: !!brevo.apiKey },
    profile,
    search: { googleKey: "", googleKeyMasked: maskSecret(search.googleKey), googleCx: search.googleCx },
  };
}

export const GET = handle(async () => ok({ ...(await snapshot()), warning: null as string | null }));

const isSecretInput = (v?: string) => !!v && !v.includes("•");

export const PUT = handle(async (req: NextRequest) => {
  const b = (await req.json()) as {
    brevo?: Partial<BrevoSettings>;
    profile?: Partial<ProfileSettings>;
    search?: Partial<SearchSettings>;
  };

  let warning: string | null = null;
  if (b.brevo) {
    const { apiKey, senderName, senderEmail, replyTo, dailyCap } = b.brevo;
    const patch: Partial<BrevoSettings> = {};
    if (typeof senderName === "string") patch.senderName = senderName.slice(0, 120);
    if (typeof senderEmail === "string") patch.senderEmail = senderEmail.trim();
    if (typeof replyTo === "string") patch.replyTo = replyTo.trim();
    if (typeof dailyCap === "number" && Number.isFinite(dailyCap)) patch.dailyCap = Math.min(300, Math.max(1, Math.round(dailyCap)));
    if (isSecretInput(apiKey)) {
      if (apiKey!.startsWith("xsmtpsib-")) return fail("That's an SMTP key. Use the API v3 key (xkeysib-…).");
      patch.apiKey = apiKey!.trim().replace(/^["'`]+|["'`]+$/g, "");
      patch.verified = false;
    }
    const before = await getSetting("brevo");
    const next = await setSetting("brevo", { ...patch, ...(patch.senderEmail !== undefined && patch.senderEmail !== before.senderEmail ? { verified: false, senderActive: null } : {}) });
    if (next.apiKey && !next.verified) {
      // check the key and the sender straight away so problems show up now, not on the first send
      try {
        const checked = await refreshBrevo();
        if (checked.senderEmail && checked.senderActive === false) {
          warning = `Connected to Brevo, but ${checked.senderEmail} isn't a verified sender yet. Add it under Senders, Domains & Dedicated IPs in Brevo and click the verification link.`;
        }
      } catch (e) {
        warning = e instanceof Error ? e.message : "Couldn't verify the Brevo key";
      }
    }
  }
  if (b.profile) {
    const p = b.profile;
    await setSetting("profile", {
      yourName: p.yourName?.slice(0, 120),
      company: p.company?.slice(0, 160),
      signature: p.signature?.slice(0, 600),
      optOutLine: p.optOutLine?.slice(0, 400),
      model: p.model?.slice(0, 80),
    });
  }
  if (b.search) {
    const patch: Partial<SearchSettings> = {};
    if (isSecretInput(b.search.googleKey)) patch.googleKey = normalizeGoogleKey(b.search.googleKey!);
    if (typeof b.search.googleCx === "string") patch.googleCx = b.search.googleCx.trim();
    await setSetting("search", patch);
  }
  return ok({ ...(await snapshot()), warning });
});
