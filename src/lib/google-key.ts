/**
 * Google API key recognition — shared by the Gemini key pool and any other place that
 * accepts a Google credential.
 *
 * Google issues two generations of keys:
 *
 *  - "Standard" keys: `AIza` + 35 URL-safe chars (39 total). Being retired — unrestricted
 *    ones are already rejected by the Gemini API and the rest follow.
 *  - "Auth" keys:     `AQ.` + a long URL-safe token (about 53 chars). Issued by AI Studio
 *    today. Note the DOT: a character class of `[A-Za-z0-9_-]` rejects every one of them.
 *
 * A key's shape is not a contract, so this check is deliberately a *sanity* check that
 * catches obvious paste mistakes (truncated / masked / multi-token strings). Whether a key
 * really works is always decided by Google (see `verifyKey` in gemini.ts).
 */

export type GoogleKeyFormat = "auth" | "standard" | "unknown";

export type GoogleKeyCheck =
  | { ok: true; key: string; format: GoogleKeyFormat }
  | { ok: false; key: string; error: string };

/** Legacy "Standard" key: AIza + 35 chars = 39 total. */
export const STANDARD_KEY_RE = /^AIza[A-Za-z0-9_-]{35}$/;

/** New "Auth" key: AQ. + token. Dots, dashes, underscores (and ~) may all appear in the token. */
export const AUTH_KEY_RE = /^AQ\.[A-Za-z0-9._~-]{16,}$/;

/** Anything else that is plausibly a key — kept so a future prefix doesn't break the app again. */
const GENERIC_KEY_RE = /^[A-Za-z0-9._~-]{20,256}$/;

const ASSIGNMENT_PREFIX_RE = /^(?:export\s+)?(?:key|api[_-]?key|gemini[_-]?api[_-]?key|google[_-]?api[_-]?key)\s*[=:]\s*/i;

/**
 * Cleans what people really paste: surrounding quotes/backticks, `KEY=` / `export KEY=`
 * prefixes, a `Bearer ` prefix, `x-goog-api-key:` header copies, zero-width characters
 * and trailing separators.
 */
export function normalizeGoogleKey(raw: string): string {
  let s = (raw ?? "").replace(/[\u200B-\u200D\u2060\uFEFF]/g, "").trim();
  for (let i = 0; i < 3; i++) {
    const before = s;
    s = s
      .replace(/^x-goog-api-key\s*:\s*/i, "")
      .replace(/^bearer\s+/i, "")
      .replace(ASSIGNMENT_PREFIX_RE, "")
      .replace(/^[\s"'`“”‘’]+|[\s"'`“”‘’,;]+$/g, "");
    if (s === before) break;
  }
  return s;
}

/** True for the legacy `AIza…` format. */
export const isStandardKey = (key: string) => key.startsWith("AIza");
/** True for the new `AQ.…` format. */
export const isAuthKey = (key: string) => key.startsWith("AQ.");

/** Validate + classify a (possibly messy) pasted key. */
export function checkGoogleKey(raw: string): GoogleKeyCheck {
  const key = normalizeGoogleKey(raw);
  const fail = (error: string): GoogleKeyCheck => ({ ok: false, key, error });

  if (!key) return fail("Empty key");

  // Masked / shortened strings copied from the AI Studio key list or from a log.
  if (/[…•●*]|\.{3,}/.test(key)) {
    return fail("This looks like a shortened or masked key. Open the key in AI Studio and use “Copy key” to get the full value.");
  }
  if (/\s/.test(key)) return fail("A key can't contain spaces — put one key per line.");

  if (isStandardKey(key)) {
    if (STANDARD_KEY_RE.test(key)) return { ok: true, key, format: "standard" };
    return fail(
      `This AIza… key is ${key.length} characters long, but they are exactly 39. It looks ${key.length < 39 ? "truncated" : "like extra characters were pasted with it"}.`,
    );
  }

  if (isAuthKey(key)) {
    if (AUTH_KEY_RE.test(key)) return { ok: true, key, format: "auth" };
    return fail(
      key.length < 20
        ? "This AQ. key looks truncated. Open the key in AI Studio and use “Copy key” to get the full value."
        : "This AQ. key contains characters that aren't allowed in a Google key. Check for stray punctuation.",
    );
  }

  if (GENERIC_KEY_RE.test(key)) return { ok: true, key, format: "unknown" };

  return fail("Doesn't look like a Google API key. Keys from Google AI Studio start with AQ. (new) or AIza (legacy).");
}

/** Extra guidance appended to an authentication failure, depending on the key generation. */
export function authFailureHint(key: string): string {
  if (isStandardKey(key)) {
    return " This is a legacy AIza… key — Google is phasing these out. Create a new key at aistudio.google.com/apikey (it will start with AQ.) and add that instead.";
  }
  if (isAuthKey(key)) {
    return " Make sure you copied the full key from AI Studio (“Copy key”, not the shortened list value) and that it hasn't been deleted.";
  }
  return "";
}
