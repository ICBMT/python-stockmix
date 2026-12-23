import { fail, handle, ok } from "@/lib/http";
import { refreshBrevo } from "@/lib/brevo";
import { maskSecret } from "@/lib/settings";

export const dynamic = "force-dynamic";

export const POST = handle(async () => {
  try {
    const b = await refreshBrevo();
    const warning =
      b.senderEmail && b.senderActive === false
        ? `Connected, but ${b.senderEmail} isn't a verified sender in Brevo yet. Add it under Senders, Domains & Dedicated IPs and click the verification link.`
        : !b.senderEmail
          ? "Connected. Now enter the sender email you verified in Brevo."
          : null;
    return ok({ ...b, apiKey: "", apiKeyMasked: maskSecret(b.apiKey), hasKey: true, warning });
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Verification failed");
  }
});
