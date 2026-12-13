import "server-only";
import { isNonPublicIp } from "./outbound-security";

const DNS_FAILURE_CODES = new Set(["EAI_AGAIN", "ENOTFOUND", "ESERVFAIL"]);
const PUBLIC_DNS_SERVERS = ["1.1.1.1", "8.8.8.8", "9.9.9.9"];
const CACHE_TTL_MS = 5 * 60_000;

const resolvedHostCache = new Map<string, { address: string; expiresAt: number }>();

function combineSignals(signalA?: AbortSignal | null, signalB?: AbortSignal): AbortSignal | undefined {
  if (signalA && signalB && "any" in AbortSignal) return AbortSignal.any([signalA, signalB]);
  return signalA ?? signalB;
}

function isDnsLookupError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current && typeof current === "object"; depth++) {
    const rec = current as { code?: unknown; cause?: unknown };
    if (typeof rec.code === "string" && DNS_FAILURE_CODES.has(rec.code)) return true;
    current = rec.cause;
  }
  return false;
}

function configuredSupabaseHost(): string | null {
  const raw = process.env.SUPABASE_URL?.trim();
  if (!raw) return null;
  try {
    return new URL(raw).hostname.toLowerCase();
  } catch {
    return null;
  }
}

async function resolveViaDoh(hostname: string, signal?: AbortSignal): Promise<string | null> {
  try {
    const dohUrl = new URL("https://1.1.1.1/dns-query");
    dohUrl.searchParams.set("name", hostname);
    dohUrl.searchParams.set("type", "A");
    const response = await fetch(dohUrl, {
      headers: { Accept: "application/dns-json" },
      redirect: "error",
      signal: combineSignals(signal, AbortSignal.timeout(2500)),
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as { Answer?: Array<{ type?: number; data?: unknown }> };
    const candidate = payload.Answer?.find(
      (entry) => entry.type === 1 && typeof entry.data === "string" && !isNonPublicIp(entry.data),
    );
    return typeof candidate?.data === "string" ? candidate.data : null;
  } catch {
    return null;
  }
}

async function resolvePublicSupabaseIp(hostname: string, signal?: AbortSignal): Promise<string | null> {
  const now = Date.now();
  const cached = resolvedHostCache.get(hostname);
  if (cached && cached.expiresAt > now && !isNonPublicIp(cached.address)) {
    return cached.address;
  }

  try {
    const dns = await import("node:dns/promises");
    if (typeof dns.Resolver === "function") {
      const resolver = new dns.Resolver();
      resolver.setServers(PUBLIC_DNS_SERVERS);
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const ipv4List = await Promise.race([
          resolver.resolve4(hostname),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error("Public DNS resolution timeout")), 2500);
          }),
        ]);
        const valid = ipv4List.find((ip) => !isNonPublicIp(ip));
        if (valid) {
          resolvedHostCache.set(hostname, { address: valid, expiresAt: now + CACHE_TTL_MS });
          return valid;
        }
      } catch {
        // Fall through to DoH lookup below.
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
  } catch {
    // Edge runtimes without node:dns/promises fall through cleanly.
  }

  const dohAddress = await resolveViaDoh(hostname, signal);
  if (dohAddress) {
    resolvedHostCache.set(hostname, { address: dohAddress, expiresAt: now + CACHE_TTL_MS });
    return dohAddress;
  }
  return null;
}

async function materializeBody(input: RequestInfo | URL, init?: RequestInit): Promise<Uint8Array | undefined> {
  const rawBody = init?.body;
  if (rawBody !== undefined && rawBody !== null) {
    if (typeof rawBody === "string") return new TextEncoder().encode(rawBody);
    if (rawBody instanceof URLSearchParams) return new TextEncoder().encode(rawBody.toString());
    if (rawBody instanceof ArrayBuffer) return new Uint8Array(rawBody);
    if (ArrayBuffer.isView(rawBody)) {
      return new Uint8Array(rawBody.buffer, rawBody.byteOffset, rawBody.byteLength);
    }
    if (typeof Blob !== "undefined" && rawBody instanceof Blob) {
      return new Uint8Array(await rawBody.arrayBuffer());
    }
    if (typeof ReadableStream !== "undefined" && rawBody instanceof ReadableStream) {
      return new Uint8Array(await new Response(rawBody).arrayBuffer());
    }
  }
  if (input instanceof Request && input.body) {
    return new Uint8Array(await input.clone().arrayBuffer());
  }
  return undefined;
}

async function fetchViaResolvedIp(
  url: URL,
  resolvedIp: string,
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  signal: AbortSignal | undefined,
): Promise<Response> {
  const https = await import("node:https");
  const headers = new Headers(input instanceof Request ? input.headers : undefined);
  if (init?.headers) {
    new Headers(init.headers).forEach((value, key) => headers.set(key, value));
  }
  const outgoingHeaders: Record<string, string> = {};
  headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (lower !== "host" && lower !== "content-length" && lower !== "accept-encoding") {
      outgoingHeaders[key] = value;
    }
  });
  outgoingHeaders.host = url.host;

  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  const payload = method === "GET" || method === "HEAD" ? undefined : await materializeBody(input, init);
  if (payload) {
    outgoingHeaders["content-length"] = String(payload.byteLength);
  }

  return new Promise<Response>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException("The operation was aborted.", "AbortError"));
      return;
    }

    const req = https.request(
      {
        host: resolvedIp,
        port: url.port ? Number(url.port) : 443,
        servername: url.hostname,
        method,
        path: `${url.pathname}${url.search}`,
        headers: outgoingHeaders,
        rejectUnauthorized: true,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer | string) => {
          chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
        });
        res.on("end", () => {
          cleanup();
          const responseHeaders = new Headers();
          for (const [key, value] of Object.entries(res.headers)) {
            if (Array.isArray(value)) {
              for (const item of value) responseHeaders.append(key, item);
            } else if (typeof value === "string") {
              responseHeaders.set(key, value);
            }
          }
          const status = res.statusCode ?? 502;
          const body = status === 204 || status === 205 || status === 304 ? null : Buffer.concat(chunks);
          resolve(new Response(body, { status, statusText: res.statusMessage ?? "", headers: responseHeaders }));
        });
        res.on("error", (err) => {
          cleanup();
          reject(err);
        });
      },
    );

    const onAbort = () => {
      cleanup();
      req.destroy(
        signal?.reason instanceof Error
          ? signal.reason
          : new DOMException("The operation was aborted.", "AbortError"),
      );
    };

    const cleanup = () => {
      signal?.removeEventListener("abort", onAbort);
    };

    signal?.addEventListener("abort", onAbort, { once: true });
    req.on("error", (err) => {
      cleanup();
      reject(err);
    });

    if (payload && payload.byteLength > 0) req.write(payload);
    req.end();
  });
}

/**
 * Returns a bounded `fetch` wrapper for configured Supabase origins with an automatic
 * public-DNS fallback (`1.1.1.1`/`8.8.8.8`/DoH) if the host OS DNS fails transiently (`EAI_AGAIN`/`ENOTFOUND`).
 */
export function createSupabaseFetch(timeoutMs = 8000): typeof fetch {
  return async (input, init) => {
    const timeoutSignal =
      typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(timeoutMs) : undefined;
    const signal = combineSignals(init?.signal, timeoutSignal);
    try {
      return await fetch(input, { ...init, ...(signal ? { signal } : {}) });
    } catch (error) {
      if (!isDnsLookupError(error)) throw error;
      if (typeof process === "undefined" || !process.versions?.node) throw error;

      let targetUrl: URL;
      try {
        targetUrl = input instanceof Request ? new URL(input.url) : new URL(String(input));
      } catch {
        throw error;
      }

      const supabaseHost = configuredSupabaseHost();
      if (targetUrl.protocol !== "https:" || !supabaseHost || targetUrl.hostname.toLowerCase() !== supabaseHost) {
        throw error;
      }

      const resolvedIp = await resolvePublicSupabaseIp(targetUrl.hostname, signal);
      if (!resolvedIp) throw error;

      try {
        return await fetchViaResolvedIp(targetUrl, resolvedIp, input, init, signal);
      } catch (fallbackError) {
        resolvedHostCache.delete(targetUrl.hostname);
        throw fallbackError;
      }
    }
  };
}

/** @internal Clears cached DNS fallback entries (for unit tests). */
export function clearSupabaseFetchDnsCache(): void {
  resolvedHostCache.clear();
}
