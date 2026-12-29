// Edge gate: the request checks of dispatch.ts that need no database and no secret, run on Cloudflare before a
// request is sent through the tunnel. Malformed, cross-site and anonymous calls are answered at the edge (free), so
// they never cost API CPU or a database connection. Same order, status codes, problem codes and messages as the
// API, which still runs every check itself (the edge is a filter, never the authority).
//
// Order: method override → path decoding → known operation → path parameters → CSRF pre-check → session cookie
// present → body size. Skipped here and left to the API: burst rate limits, CSRF token signature, session validity,
// roles, branch scope.
import { apiRoutes } from "./api-routes";
import { problem } from "./problem";

export const API_PREFIX = "/api/v1";
const MAX_BODY_BYTES = 262_144;
const TOKEN = /^[\w-]{43}$/;
const BAD_PARAMETER = /[\0\r\n<>'"\;]/;
/** A program with an API key: no cookies and no CSRF token. The API checks the key and which operations it may use. */
const API_KEY = /^Bearer\s+frg_key_[\w-]{43}$/i;
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Operations reachable without a session; tests/unit/worker/api-gate.test.ts keeps it equal to the BFF's public routes. */
export const PUBLIC_OPERATIONS: ReadonlySet<string> = new Set([
  "GET /health",
  "GET /session",
  "POST /setup",
  "POST /auth/login",
  "POST /auth/mfa/challenge",
  "POST /auth/otp",
  "POST /auth/otp/verify",
  "POST /auth/recovery",
  "POST /auth/recovery/confirm",
  "POST /auth/invitations/lookup",
  "POST /auth/invitations/accept",
  "POST /webhooks/payments/{branchId}",
]);

interface Pattern {
  method: string;
  template: string;
  segments: Array<string | null>;
  specificity: number;
}

const patterns: Pattern[] = apiRoutes
  .map(([method, template]) => {
    const segments = template
      .slice(1)
      .split("/")
      .map((part) => (part.startsWith("{") ? null : part));
    return { method, template, segments, specificity: segments.filter((part) => part !== null).length };
  })
  .sort((a, b) => b.specificity - a.specificity);

const fits = (pattern: Pattern, segments: readonly string[]) =>
  pattern.segments.length === segments.length &&
  pattern.segments.every((part, i) => part === null || part === segments[i]);

/** createRouteMatcher() in server/api/router.ts: most literal segments wins; a more specific route of another verb hides it. */
export function matchOperation(
  method: string,
  segments: readonly string[],
): { template: string; params: string[] } | null {
  const verb = method === "HEAD" ? "GET" : method;
  const match = patterns.find((pattern) => pattern.method === verb && fits(pattern, segments));
  if (!match) return null;
  if (patterns.some((pattern) => pattern.specificity > match.specificity && fits(pattern, segments))) return null;
  return {
    template: match.template,
    params: match.segments.flatMap((part, i) => (part === null ? [segments[i] ?? ""] : [])),
  };
}

function cookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const index = part.indexOf("=");
    if (index > 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return null;
}

function allowedOrigins(url: URL, extra: string | undefined): Set<string> {
  const origins = new Set([url.origin]);
  for (const candidate of (extra ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean)) {
    try {
      origins.add(new URL(candidate).origin);
    } catch {
      // Ignore malformed entries, like the API does.
    }
  }
  return origins;
}

export interface GateEnv {
  /** Extra browser origins the API also accepts (same value as the API's FORGE_ALLOWED_ORIGINS). */
  FORGE_ALLOWED_ORIGINS?: string;
}

/** Returns the edge's answer for a request the API would reject anyway, or null to forward it. */
export function apiGate(request: Request, env: GateEnv): Response | null {
  const url = new URL(request.url);
  const pathname = url.pathname;
  if (!pathname.startsWith(`${API_PREFIX}/`)) return null;
  const method = request.method.toUpperCase();

  if (["x-http-method-override", "x-method-override", "x-http-method"].some((name) => request.headers.has(name))) {
    return problem(400, "method-override-forbidden", "HTTP method override headers are not permitted.", pathname);
  }

  let segments: string[];
  try {
    segments = pathname
      .slice(API_PREFIX.length + 1)
      .split("/")
      .map(decodeURIComponent);
    if (segments.some((segment) => segment.includes("\0"))) throw new Error("Null byte in path");
  } catch {
    return problem(400, "invalid-path", "Invalid request path.", pathname);
  }

  const operation = matchOperation(method, segments);
  if (!operation) return problem(404, "not-found", "API operation could not be found.", pathname);
  if (operation.params.some((value) => !value || value.length > 128 || BAD_PARAMETER.test(value))) {
    return problem(400, "validation-error", "Invalid path parameter.", pathname);
  }
  if (operation.template === "/health") return null;

  const key = `${method === "HEAD" ? "GET" : method} ${operation.template}`;
  const isPublic = PUBLIC_OPERATIONS.has(key);
  const isSignatureWebhook = isPublic && operation.template.startsWith("/webhooks/");
  const unsafe = !SAFE_METHODS.has(method);

  const hasApiKey = API_KEY.test(request.headers.get("authorization")?.trim() ?? "");

  if (unsafe && !isSignatureWebhook && !hasApiKey) {
    const origin = request.headers.get("origin");
    const csrfCookie = cookie(request, "forge_csrf");
    const token = request.headers.get("x-csrf-token") ?? "";
    if (
      request.headers.get("sec-fetch-site") === "cross-site" ||
      (origin !== null && !allowedOrigins(url, env.FORGE_ALLOWED_ORIGINS).has(origin)) ||
      !csrfCookie ||
      !TOKEN.test(csrfCookie) ||
      !TOKEN.test(token)
    ) {
      return problem(
        403,
        "csrf-validation-failed",
        "The security token is missing or invalid. Refresh and retry.",
        pathname,
      );
    }
  }

  if (!isPublic && !hasApiKey && !TOKEN.test(cookie(request, "forge_session") ?? "")) {
    return problem(401, "unauthenticated", "Sign in to continue.", pathname);
  }

  if (unsafe && Number(request.headers.get("content-length")) > MAX_BODY_BYTES) {
    return problem(
      413,
      "payload-too-large",
      `Request exceeds ${Math.floor(MAX_BODY_BYTES / 1024)} KB limit.`,
      pathname,
    );
  }
  return null;
}
