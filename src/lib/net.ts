import dns from "node:dns/promises";
import net from "node:net";

export function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      a >= 224
    );
  }
  if (net.isIPv6(ip)) {
    const l = ip.toLowerCase();
    if (l === "::1" || l === "::") return true;
    if (l.startsWith("fc") || l.startsWith("fd") || l.startsWith("fe8") || l.startsWith("fe9") || l.startsWith("fea") || l.startsWith("feb")) return true;
    if (l.startsWith("::ffff:")) {
      const rest = l.slice(7);
      return rest.includes(":") ? true : isPrivateIp(rest);
    }
    return false;
  }
  return true;
}

export async function assertPublicHost(host: string): Promise<void> {
  const h = host.toLowerCase();
  if (!h || h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".localhost")) {
    throw new Error("Blocked host");
  }
  if (net.isIP(h)) {
    if (isPrivateIp(h)) throw new Error("Blocked private address");
    return;
  }
  const addrs = await dns.lookup(h, { all: true });
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) {
    throw new Error("Blocked private address");
  }
}

/** Normalises user input (url, domain, messy paste) into a bare hostname. */
export function normalizeDomain(input: string): string | null {
  let raw = input.trim().replace(/^["'<\s]+|["'>\s,;]+$/g, "");
  if (!raw) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `https://${raw}`;
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    let host = u.hostname.toLowerCase().replace(/^www\./, "");
    if (!host.includes(".") || host.length > 253) return null;
    if (!/^[a-z0-9.-]+$/.test(host)) return null;
    host = host.replace(/\.$/, "");
    if (net.isIP(host) && isPrivateIp(host)) return null;
    return host;
  } catch {
    return null;
  }
}

export function parseTargets(text: string): string[] {
  const seen = new Set<string>();
  for (const part of text.split(/[\s,;\n]+/)) {
    const d = normalizeDomain(part);
    if (d) seen.add(d);
  }
  return [...seen];
}

export type FetchResult = {
  ok: boolean;
  status: number;
  url: string;
  text: string;
  contentType: string;
};

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

async function readLimited(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < maxBytes) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    chunks.push(value);
    size += value.byteLength;
  }
  try {
    await reader.cancel();
  } catch {
    /* ignore */
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8");
}

export async function safeFetch(
  url: string,
  opts: { timeoutMs?: number; maxBytes?: number; headers?: Record<string, string> } = {},
): Promise<FetchResult> {
  const timeoutMs = opts.timeoutMs ?? 12000;
  const maxBytes = opts.maxBytes ?? 6_000_000;
  let current = url;
  for (let hop = 0; hop < 5; hop++) {
    const u = new URL(current);
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("Unsupported protocol");
    if (u.port && u.port !== "80" && u.port !== "443") throw new Error("Blocked port");
    await assertPublicHost(u.hostname);
    const res = await fetch(current, {
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "User-Agent": UA, Accept: "text/html,application/json;q=0.9,*/*;q=0.5", ...opts.headers },
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      current = new URL(res.headers.get("location")!, current).toString();
      continue;
    }
    const text = await readLimited(res, maxBytes);
    return {
      ok: res.ok,
      status: res.status,
      url: current,
      text,
      contentType: res.headers.get("content-type") ?? "",
    };
  }
  throw new Error("Too many redirects");
}
