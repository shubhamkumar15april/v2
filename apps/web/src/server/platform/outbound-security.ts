import "server-only";
import { invalid, Problem } from "../api/problem";

const RESERVED_V4_RANGES: Array<[number, number]> = [
  [0x00000000, 0x00ffffff], // 0.0.0.0/8 ("this network")
  [0x0a000000, 0x0affffff], // 10.0.0.0/8 (RFC 1918 private)
  [0x64400000, 0x647fffff], // 100.64.0.0/10 (CGNAT / carrier internal)
  [0x7f000000, 0x7fffffff], // 127.0.0.0/8 (loopback)
  [0xa9fe0000, 0xa9feffff], // 169.254.0.0/16 (link-local / cloud metadata)
  [0xac100000, 0xac1fffff], // 172.16.0.0/12 (RFC 1918 private)
  [0xc0000000, 0xc00000ff], // 192.0.0.0/24 (IETF protocol assignments)
  [0xc0000200, 0xc00002ff], // 192.0.2.0/24 (TEST-NET-1)
  [0xc0586300, 0xc05863ff], // 192.88.99.0/24 (6to4 relay)
  [0xc0a80000, 0xc0a8ffff], // 192.168.0.0/16 (RFC 1918 private)
  [0xc6120000, 0xc613ffff], // 198.18.0.0/15 (benchmark internal)
  [0xc6336400, 0xc63364ff], // 198.51.100.0/24 (TEST-NET-2)
  [0xcb007100, 0xcb0071ff], // 203.0.113.0/24 (TEST-NET-3)
  [0xe0000000, 0xffffffff], // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved/broadcast
];

const LAN_RFC1918_RANGES: Array<[number, number]> = [
  [0x0a000000, 0x0affffff], // 10.0.0.0/8
  [0xac100000, 0xac1fffff], // 172.16.0.0/12
  [0xc0a80000, 0xc0a8ffff], // 192.168.0.0/16
];

function parseStrictIpv4ToInt(host: string): number | null {
  const parts = host.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    value = ((value << 8) | n) >>> 0;
  }
  return value;
}

function normalizeHost(hostname: string): string {
  return hostname.replace(/^\[|\]$/g, "").split("%")[0]!.toLowerCase();
}

function extractMappedIpv4(ipv6: string): string | null {
  if (!ipv6.startsWith("::ffff:")) return null;
  const tail = ipv6.slice(7);
  if (tail.includes(".")) return tail;
  const hextets = tail.split(":");
  if (hextets.length === 2 && /^[0-9a-f]{1,4}$/.test(hextets[0]!) && /^[0-9a-f]{1,4}$/.test(hextets[1]!)) {
    const hi = parseInt(hextets[0]!, 16);
    const lo = parseInt(hextets[1]!, 16);
    return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
  }
  return null;
}

export function isNonPublicIp(rawHost: string): boolean {
  const host = normalizeHost(rawHost);
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host) || /^0[0-7]+\./.test(host)) {
    return true;
  }
  const v4 = parseStrictIpv4ToInt(host);
  if (v4 !== null) {
    return RESERVED_V4_RANGES.some(([lo, hi]) => v4 >= lo && v4 <= hi);
  }
  const mapped = extractMappedIpv4(host);
  if (mapped) {
    const mv4 = parseStrictIpv4ToInt(mapped);
    return mv4 === null || RESERVED_V4_RANGES.some(([lo, hi]) => mv4 >= lo && mv4 <= hi);
  }
  if (host.includes(":")) {
    return (
      host === "::" ||
      host === "::1" ||
      host.startsWith("fe80:") ||
      host.startsWith("fe9") ||
      host.startsWith("fea") ||
      host.startsWith("feb") ||
      host.startsWith("fc") ||
      host.startsWith("fd") ||
      host.startsWith("ff")
    );
  }
  return false;
}

export function isPermittedPrivateLanAddress(rawHost: string): boolean {
  const host = normalizeHost(rawHost);
  if (host.endsWith(".local")) return true;
  const v4 = parseStrictIpv4ToInt(host);
  if (v4 !== null) {
    return LAN_RFC1918_RANGES.some(([lo, hi]) => v4 >= lo && v4 <= hi);
  }
  return false;
}

function isDangerousHostname(rawHost: string): boolean {
  const host = normalizeHost(rawHost);
  return (
    host === "metadata.google.internal" ||
    host === "metadata" ||
    host.endsWith(".internal") ||
    host.endsWith(".arpa") ||
    host.endsWith(".nip.io") ||
    host.endsWith(".sslip.io") ||
    host.endsWith(".localtest.me")
  );
}

/**
 * Resolves DNS in Node runtimes before outbound HTTP(S) requests to stop DNS-rebinding SSRF attacks.
 */
export async function assertSafeOutboundTarget(rawUrl: string, allowPrivateLan: boolean): Promise<URL> {
  const parsed = new URL(rawUrl);
  const host = normalizeHost(parsed.hostname);

  if (isDangerousHostname(host)) {
    invalid("Blocked internal or metadata destination host.");
  }

  if (isNonPublicIp(host)) {
    if (!allowPrivateLan || !isPermittedPrivateLanAddress(host)) {
      invalid("Blocked private, loopback, or reserved IP destination.");
    }
    return parsed;
  }

  if (!allowPrivateLan && (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local"))) {
    invalid("Localhost and mDNS hosts require HTTPS public gateways or explicit private LAN configuration.");
  }

  // Perform live DNS resolution on Node runtimes to block domains resolving to internal IPs (e.g. DNS rebinding).
  try {
    const dns = await import("node:dns/promises");
    if (typeof dns.lookup === "function") {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const records = await Promise.race([
          dns.lookup(host, { all: true, verbatim: true }),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error("DNS lookup timeout")), 1500);
          }),
        ]);
        for (const rec of records) {
          if (isNonPublicIp(rec.address)) {
            if (!allowPrivateLan || !isPermittedPrivateLanAddress(rec.address)) {
              throw new Problem(422, "ssrf-blocked", "Outbound target resolved to a blocked internal IP address.");
            }
          }
        }
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
  } catch (err) {
    if (err instanceof Problem) throw err;
    // Ignore when running in edge isolates where node:dns/promises is unavailable, or fail closed on fetch.
  }

  return parsed;
}

/**
 * Reads a JSON response up to `maxBytes` to prevent memory exhaustion / DoS from hostile upstream payloads.
 */
export async function readBoundedJsonResponse<T>(response: Response, maxBytes = 2 * 1024 * 1024): Promise<T> {
  const contentLengthHeader = response.headers.get("content-length");
  if (contentLengthHeader) {
    const len = Number(contentLengthHeader);
    if (Number.isFinite(len) && len > maxBytes) {
      throw new Problem(502, "upstream-payload-too-large", "External gateway response exceeded safety size limit.");
    }
  }

  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new Problem(502, "upstream-payload-too-large", "External gateway response exceeded safety size limit.");
    }
    return JSON.parse(text) as T;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Problem(502, "upstream-payload-too-large", "External gateway response exceeded safety size limit.");
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const merged = Buffer.concat(chunks.map((c) => Buffer.from(c)));
  return JSON.parse(merged.toString("utf8")) as T;
}

const KNOWN_SAMPLE_OR_WEAK_SECRETS = new Set([
  "t!mew@tch#123@",
  "changeme",
  "password",
  "secret",
  "123456",
  "1234567890123456",
  "default",
  "testsecret",
]);

export function assertStrongConnectorSecret(secretValue: string, minLength: number, label = "API secret"): string {
  const trimmed = secretValue.trim();
  if (trimmed.length < minLength) {
    invalid(`${label} must be at least ${minLength} characters long.`);
  }
  if (/[\r\n\0]/.test(trimmed)) {
    invalid(`${label} contains illegal control characters.`);
  }
  if (KNOWN_SAMPLE_OR_WEAK_SECRETS.has(trimmed.toLowerCase()) || /^(.)\1+$/.test(trimmed)) {
    invalid(`Rejecting weak or documentation-sample ${label}. Generate a unique secret.`);
  }
  return trimmed;
}

export function redactUpstreamMessage(raw: string, secretsToMask: string[] = []): string {
  let cleaned = raw.replace(/[\r\n\0]+/g, " ").trim();
  cleaned = cleaned.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[REDACTED]");
  cleaned = cleaned.replace(/(X-Api-Key[:=]\s*)[^\s,;]+/gi, "$1[REDACTED]");
  for (const s of secretsToMask) {
    if (s && s.length >= 6) {
      cleaned = cleaned.split(s).join("[REDACTED]");
    }
  }
  return cleaned.slice(0, 200);
}
