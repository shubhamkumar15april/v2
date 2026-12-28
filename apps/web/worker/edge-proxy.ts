// Cloudflare Worker edge for Forge (ADR 0005, ADR 0006): `/api/*` goes to the Forge API host through Cloudflare
// Tunnel, everything else goes to the Next.js handler (OpenNext today; static assets once FORGE_RENDER_MODE=static
// exists). The browser keeps one origin, so cookies and the double-submit CSRF token work unchanged and no CORS
// headers are ever needed.
//
// Off by default: without FORGE_API_ORIGIN every request, `/api/*` included, stays on the Next.js handler, which is
// how production runs today (the legacy BFF in apps/web/src/server).

import { apiGate, type GateEnv } from "./api-gate";
import { compressDownload } from "./compress-download";
import { problem } from "./problem";
import { edgeRateLimit, type RateLimitEnv } from "./rate-limit";

/** The subset of a Worker handler this edge wraps (OpenNext's generated worker, or a static-assets handler). */
export interface EdgeHandler<E> {
  fetch(request: Request, env: E, ctx: unknown): Response | Promise<Response>;
}

export interface EdgeEnv extends GateEnv, RateLimitEnv {
  /** API host behind the tunnel, e.g. `https://api.forge.example`. Unset: the Worker serves `/api/*` itself. */
  FORGE_API_ORIGIN?: string;
  /**
   * Secret marking requests this Worker sent to the API. The API's legacy proxy (YARP) copies request headers, so
   * an unported operation coming back to this Worker still carries it and is served by the built-in BFF instead of
   * being sent to the API again. Required whenever FORGE_API_ORIGIN is set.
   */
  FORGE_EDGE_SECRET?: string;
  /** Optional Cloudflare Access service token, so only this Worker can reach the tunnel hostname. */
  FORGE_API_ACCESS_CLIENT_ID?: string;
  FORGE_API_ACCESS_CLIENT_SECRET?: string;
}

export const EDGE_HEADER = "x-forge-edge";

/** Hop-by-hop and edge-owned headers that are never forwarded as the client sent them. */
const DROPPED_REQUEST_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host",
  "forwarded",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "x-real-ip",
  "cdn-loop",
  "cf-access-client-id",
  "cf-access-client-secret",
  EDGE_HEADER,
]);

/** Only this Worker's own schedule may call it (worker/scheduled.ts), so nobody outside gets past the edge. */
const isInternalPath = (pathname: string) => /^\/+api\/+internal(?:\/|$)/i.test(pathname);

const isApiPath = (pathname: string) => pathname === "/api" || pathname.startsWith("/api/");

/** Constant-time string comparison (the edge secret must not leak through timing). */
function sameSecret(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  let diff = left.length ^ right.length;
  for (let i = 0; i < Math.max(left.length, right.length); i++) diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  return diff === 0;
}

/** Builds the upstream request: same method, body and end-to-end headers; forwarding headers set by the edge only. */
export function upstreamRequest(request: Request, env: EdgeEnv): Request {
  const url = new URL(request.url);
  const target = new URL(`${url.pathname}${url.search}`, env.FORGE_API_ORIGIN);
  const headers = new Headers();
  request.headers.forEach((value, name) => {
    const key = name.toLowerCase();
    if (!DROPPED_REQUEST_HEADERS.has(key) && !key.startsWith("cf-")) headers.set(name, value);
  });
  const client = request.headers.get("cf-connecting-ip");
  if (client) headers.set("X-Forwarded-For", client);
  headers.set("X-Forwarded-Host", url.host);
  headers.set("X-Forwarded-Proto", url.protocol.replace(":", ""));
  headers.set(EDGE_HEADER, env.FORGE_EDGE_SECRET ?? "");
  if (env.FORGE_API_ACCESS_CLIENT_ID && env.FORGE_API_ACCESS_CLIENT_SECRET) {
    headers.set("CF-Access-Client-Id", env.FORGE_API_ACCESS_CLIENT_ID);
    headers.set("CF-Access-Client-Secret", env.FORGE_API_ACCESS_CLIENT_SECRET);
  }
  const hasBody = !["GET", "HEAD"].includes(request.method.toUpperCase());
  return new Request(target, {
    method: request.method,
    headers,
    body: hasBody ? request.body : undefined,
    redirect: "manual",
    // Streams the body (CSV uploads) instead of buffering it; required by fetch for stream bodies.
    ...(hasBody ? { duplex: "half" } : {}),
  } as RequestInit);
}

/** Request with the edge header removed, for the local (Next.js) handler. */
function withoutEdgeHeader(request: Request): Request {
  if (!request.headers.has(EDGE_HEADER)) return request;
  const headers = new Headers(request.headers);
  headers.delete(EDGE_HEADER);
  return new Request(request, { headers });
}

/**
 * Wraps a Next.js handler with the `/api/*` proxy. `upstream` is injectable for tests; in the Worker it is the
 * global fetch.
 */
export function createEdgeWorker<E extends EdgeEnv>(
  next: EdgeHandler<E>,
  upstream: typeof fetch = (input, init) => fetch(input, init),
) {
  return {
    async fetch(request: Request, env: E, ctx: unknown): Promise<Response> {
      const url = new URL(request.url);
      if (isInternalPath(url.pathname)) {
        return problem(404, "not-found", "API operation could not be found.", url.pathname);
      }
      const origin = env.FORGE_API_ORIGIN?.trim();
      if (!isApiPath(url.pathname)) return next.fetch(withoutEdgeHeader(request), env, ctx);
      if (!origin) {
        const limited = await edgeRateLimit(request, env);
        return limited ?? compressDownload(request, await next.fetch(withoutEdgeHeader(request), env, ctx));
      }

      const secret = env.FORGE_EDGE_SECRET ?? "";
      if (secret.length < 32) {
        console.error("FORGE_API_ORIGIN is set but FORGE_EDGE_SECRET is missing or shorter than 32 characters.");
        return problem(500, "internal-error", "An unexpected error occurred.", url.pathname);
      }

      // A request the API forwarded back to its legacy BFF (an operation not ported yet): serve it here.
      const marker = request.headers.get(EDGE_HEADER);
      if (marker !== null && sameSecret(marker, secret)) return next.fetch(withoutEdgeHeader(request), env, ctx);

      const limited = await edgeRateLimit(request, env);
      if (limited) return limited;

      // Answer what the API would reject anyway (malformed, unknown, cross-site, anonymous) without the round trip.
      const rejected = apiGate(request, env);
      if (rejected) return rejected;

      try {
        return compressDownload(
          request,
          await upstream(upstreamRequest(request, { ...env, FORGE_API_ORIGIN: origin })),
        );
      } catch (error) {
        console.error("Forge API unreachable", error instanceof Error ? error.message : String(error));
        return problem(
          503,
          "service-unavailable",
          "Forge is temporarily unreachable. Try again shortly.",
          url.pathname,
          { "Retry-After": "5" },
        );
      }
    },
  };
}
