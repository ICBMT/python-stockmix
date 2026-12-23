import { getSetting, setSetting } from "./settings";

const BASE = "https://api.brevo.com/v3";

/** Thrown for problems that will affect every email (bad key, unverified sender, no quota). */
export class BrevoError extends Error {
  constructor(
    message: string,
    public status: number,
    public fatal: boolean,
  ) {
    super(message);
  }
}

function cleanKey(k: string) {
  return k.trim().replace(/^["'`]+|["'`]+$/g, "").replace(/^api-key\s*[:=]\s*/i, "");
}

async function brevoFetch<T>(path: string, apiKey: string, init: RequestInit = {}, timeoutMs = 20000): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      headers: { "api-key": apiKey, accept: "application/json", ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    throw new BrevoError(`Couldn't reach Brevo: ${e instanceof Error ? e.message : "network error"}`, 0, false);
  }
  const data = (await res.json().catch(() => ({}))) as { message?: string; code?: string } & T;
  if (!res.ok) {
    const raw = data.message ?? `Brevo responded ${res.status}`;
    let msg = raw;
    let fatal = false;
    if (res.status === 401) {
      msg = `Brevo rejected the API key (${raw}). Create a v3 API key at app.brevo.com → SMTP & API → API Keys (starts with xkeysib-).`;
      fatal = true;
    } else if (res.status === 403) {
      msg = `Brevo refused the request: ${raw}. If it mentions IP addresses, disable "Authorized IPs" in Security settings.`;
      fatal = true;
    } else if (/sender/i.test(raw) && /(not|invalid|valid)/i.test(raw)) {
      msg = `Brevo says the sender isn't valid: ${raw}. Add and verify this address under Senders, Domains & Dedicated IPs.`;
      fatal = true;
    } else if (res.status === 402 || /(limit|quota|credit)/i.test(raw)) {
      msg = `Brevo sending limit reached: ${raw}`;
      fatal = true;
    }
    throw new BrevoError(msg, res.status, fatal);
  }
  return data;
}

export type BrevoAccount = { email: string; credits: number | null; plan: string | null };

export async function brevoAccount(rawKey: string): Promise<BrevoAccount> {
  const apiKey = cleanKey(rawKey);
  if (apiKey.startsWith("xsmtpsib-")) {
    throw new BrevoError("That's an SMTP key (xsmtpsib-…). Use an API v3 key (xkeysib-…) from SMTP & API → API Keys.", 400, true);
  }
  const d = await brevoFetch<{ email?: string; plan?: { type?: string; creditsType?: string; credits?: number }[] }>("/account", apiKey, {}, 15000);
  const plans = d.plan ?? [];
  const send = plans.filter((p) => typeof p.credits === "number" && (!p.creditsType || /send/i.test(p.creditsType)));
  const credits = send.length ? send.reduce((n, p) => n + (p.credits ?? 0), 0) : null;
  return { email: d.email ?? "", credits, plan: plans[0]?.type ?? null };
}

/** True when the address is a validated sender in this Brevo account (or null if we can't tell). */
export async function brevoSenderActive(rawKey: string, senderEmail: string): Promise<boolean | null> {
  try {
    const d = await brevoFetch<{ senders?: { email: string; active: boolean }[] }>("/senders", cleanKey(rawKey), {}, 15000);
    const hit = (d.senders ?? []).find((s) => s.email.toLowerCase() === senderEmail.trim().toLowerCase());
    return hit ? !!hit.active : false;
  } catch {
    return null;
  }
}

export async function refreshBrevo() {
  const b = await getSetting("brevo");
  if (!b.apiKey) throw new BrevoError("No Brevo API key saved", 0, true);
  const acc = await brevoAccount(b.apiKey);
  const senderActive = b.senderEmail ? await brevoSenderActive(b.apiKey, b.senderEmail) : null;
  return setSetting("brevo", {
    verified: true,
    accountEmail: acc.email,
    credits: acc.credits,
    plan: acc.plan,
    senderActive,
    creditsCheckedAt: new Date().toISOString(),
  });
}

function toHtml(text: string) {
  const esc = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const linked = esc.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>');
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#111">${linked
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px">${p.replace(/\n/g, "<br>")}</p>`)
    .join("")}</div>`;
}

export async function brevoSend(input: { to: string; toName?: string; subject: string; text: string }): Promise<string> {
  const b = await getSetting("brevo");
  if (!b.apiKey || !b.senderEmail) {
    throw new BrevoError("Email delivery isn't configured (Settings → Email delivery)", 0, true);
  }
  const data = await brevoFetch<{ messageId?: string }>("/smtp/email", cleanKey(b.apiKey), {
    method: "POST",
    body: JSON.stringify({
      sender: { name: b.senderName || undefined, email: b.senderEmail.trim() },
      to: [{ email: input.to, name: input.toName || undefined }],
      replyTo: b.replyTo ? { email: b.replyTo.trim() } : undefined,
      subject: input.subject,
      textContent: input.text,
      htmlContent: toHtml(input.text),
      tags: ["stockmix-agent"],
    }),
  });
  return data.messageId ?? "accepted";
}
