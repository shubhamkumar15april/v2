import "server-only";
import { randomUUID } from "node:crypto";
import { STATUS_CODES } from "node:http";
import type { NextRequest } from "next/server";
import {
  authenticate,
  csrf,
  validateCsrfRequest,
  hasValidSessionCookie,
  sessionCookie,
} from "../features/identity/session";
import { burstThrottle, clientAddress } from "../features/identity/credentials";
import { hash } from "../platform/crypto";
import { withDatabase } from "../platform/postgres";
import { capacityHeader, capacityHeaderValue, currentCapacity, pausedDetail, writePaused } from "../platform/capacity";
import { identify, makeContext, type Context, type Route } from "./context";
import { apiPrefix } from "./paths";
import { forbidden, Problem } from "./problem";
import { routes } from "./registry";
import { createRouteMatcher } from "./router";

const matchRoute = createRouteMatcher(routes);
const passwordChangeRoutes = new Set(["/session", "/auth/logout", "/auth/change-password", "/health"]);
const problemType = "https://forge.invalid/problems/";

async function authorize(context: Context, route: Route, skipCsrf: boolean): Promise<void> {
  if (!skipCsrf) csrf(context);
  await authenticate(context);
  if (context.session?.mustChangePassword && !passwordChangeRoutes.has(route.path)) {
    throw new Problem(403, "password-change-required", "You must change your temporary password before using Forge.");
  }
  if (route.access !== "public") {
    const actor = identify(context);
    if (route.access !== "session" && !route.access.includes(actor.role)) forbidden();
  }
}

function sqlState(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[A-Z0-9]{5}$/.test(code) ? code : undefined;
}

function problemFor(error: unknown, health: boolean): Problem {
  if (error instanceof Problem) return error;
  if (health) return new Problem(503, "service-unavailable", "Database connectivity check failed.");
  const code = sqlState(error);
  // A database put into read-only mode (forge-tools db lock, or the provider on a full disk) pauses writes.
  if (code === "25006") {
    return new Problem(
      503,
      "service-paused",
      "The database is locked read-only. Your data is safe; changes are paused until an operator unlocks it.",
    );
  }
  if (code === "53100") {
    return new Problem(
      503,
      "service-paused",
      "Database storage is full, so changes are paused to protect your data. Ask the owner to free space or raise the limit.",
    );
  }
  if (code === "53300")
    return new Problem(503, "service-unavailable", "Forge is busy right now. Please try again in a moment.");
  if (code === "23505") return new Problem(409, "conflict", "A matching record already exists.");
  if (code === "23P01") return new Problem(409, "conflict", "This change overlaps an existing record.");
  if (code === "23514" || code === "22001" || code === "22007" || code === "22021") {
    return new Problem(422, "validation-error", "The supplied data violates a validation constraint.");
  }
  return new Problem(500, "internal-error", "An unexpected error occurred.");
}

function problemBody(error: Problem, instance: string, traceId: string) {
  return {
    type: `${problemType}${error.code}`,
    title: STATUS_CODES[error.status],
    status: error.status,
    detail: error.message,
    instance,
    traceId,
  };
}

/** Refusals counted as security events (mirrors ForgeTelemetry.SecurityProblemCodes in .NET). */
const securityProblemCodes: ReadonlySet<string> = new Set([
  "unauthenticated",
  "forbidden",
  "csrf-validation-failed",
  "rate-limit-exceeded",
  "method-override-forbidden",
  "method-not-allowed",
  "invalid-path",
  "invalid-credentials",
  "step-up-required",
  "mfa-step-up-required",
  "password-change-required",
]);

export async function dispatch(request: NextRequest): Promise<Response> {
  const pathname = request.nextUrl.pathname;
  const path = pathname.slice(apiPrefix.length + 1);
  const securityHeaders = {
    "Content-Type": "application/problem+json; charset=utf-8",
    "Cache-Control": "private, no-store, no-cache, must-revalidate",
    "X-Content-Type-Options": "nosniff",
  };
  if (
    request.headers.has("x-http-method-override") ||
    request.headers.has("x-method-override") ||
    request.headers.has("x-http-method")
  ) {
    const traceId = randomUUID();
    return Response.json(
      problemBody(
        new Problem(400, "method-override-forbidden", "HTTP method override headers are not permitted."),
        pathname,
        traceId,
      ),
      { status: 400, headers: { ...securityHeaders, "X-Correlation-ID": traceId } },
    );
  }
  let segments: string[];
  try {
    segments = path.split("/").map(decodeURIComponent);
    if (segments.some((segment) => segment.includes("\0"))) throw new Error("Null byte in path");
  } catch {
    const traceId = randomUUID();
    return Response.json(problemBody(new Problem(400, "invalid-path", "Invalid request path."), pathname, traceId), {
      status: 400,
      headers: { ...securityHeaders, "X-Correlation-ID": traceId },
    });
  }
  const match = matchRoute(request.method, segments);
  if (!match) {
    const traceId = randomUUID();
    return Response.json(
      {
        type: `${problemType}not-found`,
        status: 404,
        title: "Not Found",
        detail: "API operation could not be found.",
        instance: pathname,
        traceId,
      },
      { status: 404, headers: { ...securityHeaders, "X-Correlation-ID": traceId } },
    );
  }

  const { route, params } = match;
  const health = route.path === "/health";
  const isSignatureWebhook = route.access === "public" && route.path.startsWith("/webhooks/");
  const hasSession = hasValidSessionCookie(request);

  for (const val of Object.values(params)) {
    if (!val || val.length > 128 || /[\0\r\n<>'"\\;]/.test(val)) {
      const traceId = randomUUID();
      return Response.json(
        problemBody(new Problem(400, "validation-error", "Invalid path parameter."), pathname, traceId),
        { status: 400, headers: { ...securityHeaders, "X-Correlation-ID": traceId } },
      );
    }
  }

  if (!health) {
    // Enforce stateless in-memory burst rate limits BEFORE touching CSRF/auth or Postgres connections.
    const ip = clientAddress(request);
    const sessionToken = request.cookies.get(sessionCookie)?.value;
    const actorBucket = sessionToken ? `sess:${hash(sessionToken).slice(0, 16)}` : `ip:${ip}`;
    const isWrite = !["GET", "HEAD", "OPTIONS"].includes(request.method);
    const isAuthPublic =
      route.access === "public" && (route.path.startsWith("/auth/") || route.path.startsWith("/setup"));
    const tier = isAuthPublic ? "auth" : isWrite ? "write" : "read";
    const maxReq = tier === "auth" ? 30 : tier === "write" ? 60 : 180;
    const burst = burstThrottle(`api:${tier}:${isAuthPublic ? `ip:${ip}` : actorBucket}`, maxReq, 60_000);
    if (!burst.allowed) {
      const traceId = randomUUID();
      return Response.json(
        problemBody(
          new Problem(429, "rate-limit-exceeded", "Too many requests. Please slow down and try again shortly."),
          pathname,
          traceId,
        ),
        {
          status: 429,
          headers: {
            ...securityHeaders,
            "Retry-After": String(burst.retryAfterSeconds),
            "X-Correlation-ID": traceId,
          },
        },
      );
    }

    if (!isSignatureWebhook) {
      try {
        validateCsrfRequest(request);
      } catch (error) {
        const traceId = randomUUID();
        const problem = problemFor(error, false);
        return Response.json(problemBody(problem, pathname, traceId), {
          status: problem.status,
          headers: { ...securityHeaders, "X-Correlation-ID": traceId },
        });
      }
    }

    if (route.access !== "public" && !hasSession) {
      const traceId = randomUUID();
      return Response.json(
        problemBody(new Problem(401, "unauthenticated", "Sign in to continue."), pathname, traceId),
        {
          status: 401,
          headers: { ...securityHeaders, "X-Correlation-ID": traceId },
        },
      );
    }

    if (route.path === "/session" && !hasSession) {
      // Anonymous session probes only mint a CSRF token without opening a DB connection.
      const context = makeContext(request, null as unknown as Parameters<typeof makeContext>[1], params);
      csrf(context);
      const body = {
        authenticated: false,
        user: null,
        branchId: null,
        branchName: null,
        expiresAt: null,
        csrfToken: context.csrfToken,
        mustChangePassword: false,
      };
      return context.finalize(context.respond(body));
    }
  }

  try {
    return await withDatabase(async (db) => {
      const context = makeContext(request, db, params);
      try {
        if (!health) {
          const capacity = await currentCapacity(db);
          const header = capacityHeaderValue(capacity);
          if (header) context.headers.set(capacityHeader, header);
          if (writePaused(capacity, request.method, route.path)) {
            context.headers.set("Retry-After", "60");
            throw new Problem(503, "service-paused", pausedDetail(capacity));
          }
          await authorize(context, route, isSignatureWebhook);
        }
        const response = await route.handler(context);
        return context.finalize(response instanceof Response ? response : context.respond(response));
      } catch (error) {
        const problem = problemFor(error, health);
        if (problem.code === "service-paused") context.headers.set("Retry-After", "60");
        if (securityProblemCodes.has(problem.code)) {
          // Same audit trail as .NET's Forge.Security log (event 7101): code, method and route template only.
          console.warn("Forge security event", {
            code: problem.code,
            status: problem.status,
            method: request.method,
            route: route.path,
            traceId: context.traceId,
          });
        }
        if (problem.status >= 500 && !(error instanceof Problem)) {
          console.error("Forge API request failed", {
            traceId: context.traceId,
            route: route.path,
            sqlState: sqlState(error),
          });
        }
        context.headers.set("Content-Type", "application/problem+json; charset=utf-8");
        return context.finalize(context.respond(problemBody(problem, pathname, context.traceId), problem.status));
      }
    });
  } catch (error) {
    const traceId = randomUUID();
    console.error("Forge database connection failed", { traceId, route: route.path, sqlState: sqlState(error) });
    const problem = new Problem(
      503,
      "service-unavailable",
      health ? "Database connectivity check failed." : "Forge is temporarily unavailable.",
    );
    return Response.json(problemBody(problem, pathname, traceId), {
      status: problem.status,
      headers: { ...securityHeaders, "X-Correlation-ID": traceId },
    });
  }
}
