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
import { burstThrottle, sessionGuard } from "../features/identity/credentials";
import { clientAddress } from "../platform/client-address";
import { emailCodesOn } from "../features/identity/email-codes";
import { isKnownSetUp } from "../features/identity/setup-state";
import { hash } from "../platform/crypto";
import { limitTo, branchScope, sessionScope, type DataScope } from "../platform/data-scope";
import { DatabaseUnavailable, withDatabase } from "../platform/postgres";
import { capacityHeader, capacityHeaderValue, currentCapacity, pausedDetail, writePaused } from "../platform/capacity";
import { branchChangedProblem, branchHeader } from "./branch-guard";
import { closedBranchProblem } from "./closed-branch";
import { identify, makeContext, type Context, type Route } from "./context";
import { PageInParts } from "./page-stream";
import { apiPrefix } from "./paths";
import { authenticateKey, hasKeyShape, invalidKeyProblem, notPublicProblem, presentedKey } from "./public-api";
import { rateClassOf, ratePolicy, requestClass, tenantUnits, yieldsToTenant, type RateClass } from "./rate-policy";
import { pendingUpdateDetail } from "./pending-update";
import { isQueryTimeout, logFailure, logSecurityEvent, sqlState } from "./log";
import { needsTwoStepSetup } from "../domain/access";
import { forbidden, Problem } from "../domain/problem";
import { routes } from "./registry";
import { mayCall, permissionFor } from "./permission";
import { createRouteMatcher } from "./router";

const matchRoute = createRouteMatcher(routes);
const passwordChangeRoutes = new Set(["/session", "/auth/logout", "/auth/change-password", "/health"]);
/** What somebody can still do who has to set up two-step sign-in first: that, and choosing where they work. */
const twoStepSetupRoutes = new Set([
  ...passwordChangeRoutes,
  "/me/account",
  "/auth/mfa/setup",
  "/auth/mfa/verify",
  "/auth/switch-branch",
]);
const problemType = "https://forge.invalid/problems/";

/** Who is calling with an API key. Its cookies, if any, are not looked at. */
/** What a request may see before it is known who sent it. */
function startingScope(route: Route, params: Record<string, string>): DataScope {
  // A payment provider's message names the branch it is for, and proves itself with that branch's own secret.
  if (route.path.startsWith("/webhooks/") && params.branchId) return branchScope(params.branchId);
  return { purpose: route.path === "/setup" ? "system" : "sign-in" };
}

async function authorizeKey(context: Context, route: Route, key: string): Promise<void> {
  const address = clientAddress(context.request);
  try {
    await authenticateKey(context, route, key);
    sessionGuard.record(address, key, true);
  } catch (error) {
    if (error instanceof Problem && error.code === "invalid-api-key") {
      sessionGuard.record(address, key, false);
      context.headers.set("WWW-Authenticate", "Bearer");
    }
    throw error;
  }
}

async function authorizeSession(context: Context, skipCsrf: boolean): Promise<void> {
  if (!skipCsrf) csrf(context);
  await authenticate(context);
  const presented = context.request.cookies.get(sessionCookie)?.value;
  if (presented && hasValidSessionCookie(context.request)) {
    sessionGuard.record(clientAddress(context.request), presented, Boolean(context.session));
  }
}

const tooManyRequests = () =>
  new Problem(429, "rate-limit-exceeded", "Too many requests. Please slow down and try again shortly.");

/** One branch's share of this process. Its reads wait when it is used up; its writes and payments still go through. */
function countForTenant(context: Context, rateClass: RateClass): void {
  const units = tenantUnits(rateClass);
  if (!context.session || !units) return;
  const share = burstThrottle(`api:tenant:${context.session.branchId}`, ratePolicy().tenant, 60_000, units);
  if (share.allowed || !yieldsToTenant(rateClass)) return;
  context.headers.set("Retry-After", String(share.retryAfterSeconds));
  throw tooManyRequests();
}

async function authorize(
  context: Context,
  route: Route,
  caller: { key: string | null; skipCsrf: boolean; rateClass: RateClass },
): Promise<void> {
  if (caller.key) await authorizeKey(context, route, caller.key);
  else await authorizeSession(context, caller.skipCsrf);
  // Signing in, joining and webhooks keep the scope they started with, also in a browser that is signed in already.
  if (context.session && (route.access !== "public" || route.path === "/session"))
    await limitTo(context.db, sessionScope(context.session));
  countForTenant(context, caller.rateClass);
  if (context.session?.mustChangePassword && !passwordChangeRoutes.has(route.path)) {
    throw new Problem(403, "password-change-required", "You must change your temporary password before using Forge.");
  }
  if (context.session && needsTwoStepSetup(context.session) && !twoStepSetupRoutes.has(route.path)) {
    throw new Problem(
      403,
      "two-step-setup-required",
      "Your organization asks for two-step sign-in. Set it up in My Account to continue.",
    );
  }
  const branchChanged = branchChangedProblem(
    context.request.method,
    route,
    context.request.headers.get(branchHeader),
    context.session,
  );
  if (branchChanged) throw branchChanged;
  if (route.access !== "public") {
    const actor = identify(context);
    const allowed = mayCall(actor, route);
    const permission = permissionFor(route);
    if (permission && actor.differences?.has(permission)) {
      logFailure("permission-difference", {
        traceId: context.traceId,
        method: route.method,
        route: route.path,
        code: `${permission} as ${actor.role}: ${allowed ? "allowed, would be refused" : "refused, would be allowed"}`,
        status: allowed ? 200 : 403,
      });
    }
    if (!allowed) forbidden();
  }
  const branchClosed = closedBranchProblem(route, context.session);
  if (branchClosed) throw branchClosed;
}

/** A paused database needs an operator; a busy one is usually free again in seconds. Mirrored by .NET. */
const retryAfterOf = (problem: Problem): string | null =>
  problem.status !== 503 ? null : problem.code === "service-paused" ? "60" : "5";

/**
 * PostgreSQL gave up for lack of room, not because of the request: too many connections (53300), a lock held longer
 * than lock_timeout (55P03), a statement stopped at its time limit (57014), a deadlock (40P01) or a serialization
 * conflict (40001). Nothing was saved, so trying again is safe. Mirrored by ForgeExceptionHandler in .NET.
 */
const busyCodes: ReadonlySet<string> = new Set(["53300", "55P03", "57014", "40P01", "40001"]);

export function problemFor(error: unknown, health: boolean): Problem {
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
  if (busyCodes.has(code ?? "") || isQueryTimeout(error))
    return new Problem(503, "service-unavailable", "Forge is busy right now. Please try again in a moment.");
  if (code === "23505") return new Problem(409, "conflict", "A matching record already exists.");
  if (code === "23P01") return new Problem(409, "conflict", "This change overlaps an existing record.");
  if (code === "23514" || code === "22001" || code === "22007" || code === "22021") {
    return new Problem(422, "validation-error", "The supplied data violates a validation constraint.");
  }
  const pendingUpdate = pendingUpdateDetail(error);
  if (pendingUpdate) return new Problem(409, "conflict", pendingUpdate);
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
  "two-step-setup-required",
  "temporary-password-expired",
  "invalid-api-key",
  "operation-not-public",
  "insufficient-scope",
]);

/** A refusal decided before a request context exists: logged like any other, never cached. */
function refuse(request: NextRequest, route: string, problem: Problem, headers: Record<string, string> = {}): Response {
  const traceId = randomUUID();
  if (securityProblemCodes.has(problem.code)) {
    logSecurityEvent({ traceId, method: request.method, route, code: problem.code, status: problem.status });
  }
  return Response.json(problemBody(problem, request.nextUrl.pathname, traceId), {
    status: problem.status,
    headers: {
      "Content-Type": "application/problem+json; charset=utf-8",
      "Cache-Control": "private, no-store, no-cache, must-revalidate",
      "X-Content-Type-Options": "nosniff",
      "X-Correlation-ID": traceId,
      ...headers,
    },
  });
}

/**
 * The answer as soon as `work` has one. Work that hands it to `send` goes on afterwards: a page sent in parts keeps its
 * database connection until the last part is out.
 */
function firstAnswer(work: (send: (answer: Response) => void) => Promise<Response | null>): Promise<Response> {
  return new Promise((resolve, reject) => {
    work(resolve).then((answer) => {
      if (answer) resolve(answer);
    }, reject);
  });
}

/** The template stands in for the path in logs when no route matched: the path itself is caller input. */
const unmatched = "(unmatched)";

export async function dispatch(request: NextRequest): Promise<Response> {
  const pathname = request.nextUrl.pathname;
  const path = pathname.slice(apiPrefix.length + 1);
  if (
    request.headers.has("x-http-method-override") ||
    request.headers.has("x-method-override") ||
    request.headers.has("x-http-method")
  ) {
    return refuse(
      request,
      unmatched,
      new Problem(400, "method-override-forbidden", "HTTP method override headers are not permitted."),
    );
  }
  let segments: string[];
  try {
    segments = path.split("/").map(decodeURIComponent);
    if (segments.some((segment) => segment.includes("\0"))) throw new Error("Null byte in path");
  } catch {
    return refuse(request, unmatched, new Problem(400, "invalid-path", "Invalid request path."));
  }
  const match = matchRoute(request.method, segments);
  if (!match) return refuse(request, unmatched, new Problem(404, "not-found", "API operation could not be found."));

  const { route, params } = match;
  const health = route.path === "/health";
  const isSignatureWebhook = route.access === "public" && route.path.startsWith("/webhooks/");
  const apiKey = health ? null : presentedKey(request);
  const hasSession = !apiKey && hasValidSessionCookie(request);
  const rateClass = requestClass(rateClassOf(route), request.nextUrl.searchParams);

  for (const val of Object.values(params)) {
    if (!val || val.length > 128 || /[\0\r\n<>'"\\;]/.test(val)) {
      return refuse(request, route.path, new Problem(400, "validation-error", "Invalid path parameter."));
    }
  }

  if (!health) {
    // Enforce stateless in-memory burst rate limits BEFORE touching CSRF/auth or Postgres connections.
    const ip = clientAddress(request);
    // A cookie that cannot be a session counts against the address, so made-up values do not open fresh buckets.
    const sessionToken = hasSession ? request.cookies.get(sessionCookie)!.value : null;
    const byAddress = rateClass === "authentication" || rateClass === "webhook" || (!sessionToken && !apiKey);
    const actorBucket = byAddress
      ? `ip:${ip}`
      : `${apiKey ? "key" : "sess"}:${hash(apiKey ?? sessionToken!).slice(0, 16)}`;
    const limitName = apiKey ? "apiKey" : rateClass === "none" ? "read" : rateClass;
    const burst = burstThrottle(`api:${limitName}:${actorBucket}`, ratePolicy()[limitName], 60_000);
    const credential = apiKey ?? (byAddress ? null : sessionToken);
    const allowance = burst.allowed && credential ? sessionGuard.check(ip, credential) : burst;
    if (!allowance.allowed) {
      return refuse(request, route.path, tooManyRequests(), { "Retry-After": String(allowance.retryAfterSeconds) });
    }

    if (apiKey) {
      if (!hasKeyShape(apiKey)) {
        sessionGuard.record(ip, apiKey, false);
        return refuse(request, route.path, invalidKeyProblem(), { "WWW-Authenticate": "Bearer" });
      }
      if (!route.publicApi) return refuse(request, route.path, notPublicProblem());
    }

    // A browser never adds the Authorization header by itself, so a request with a key cannot be forged across sites.
    if (!isSignatureWebhook && !apiKey) {
      try {
        validateCsrfRequest(request);
      } catch (error) {
        return refuse(request, route.path, problemFor(error, false));
      }
    }

    if (route.access === "api-key" && !apiKey) {
      return refuse(request, route.path, new Problem(401, "unauthenticated", "Send an API key to use this operation."));
    }
    if (route.access !== "public" && !hasSession && !apiKey) {
      return refuse(request, route.path, new Problem(401, "unauthenticated", "Sign in to continue."));
    }

    if (route.path === "/session" && !hasSession && isKnownSetUp()) {
      // Anonymous session probes only mint a CSRF token without opening a DB connection. Until this process knows that
      // setup has run, they go to the handler, which asks the database.
      const context = makeContext(request, null as unknown as Parameters<typeof makeContext>[1], params);
      csrf(context);
      const session = {
        initialized: true,
        authenticated: false,
        user: null,
        branchId: null,
        branchName: null,
        branchCurrency: null,
        branchTimeZone: null,
        branchClosed: false,
        expiresAt: null,
        csrfToken: context.csrfToken,
        mustChangePassword: false,
        twoStepSetupRequired: false,
        emailCodes: emailCodesOn(),
        mfa: null,
      };
      return context.finalize(context.respond(session));
    }
  }

  try {
    return await firstAnswer((send) =>
      withDatabase(async (db) => {
        const context = makeContext(request, db, params);
        try {
          // The health check asks about the database, not about anybody's rows.
          if (!health) {
            await limitTo(db, startingScope(route, params));
            const capacity = await currentCapacity(db);
            const header = capacityHeaderValue(capacity);
            if (header) context.headers.set(capacityHeader, header);
            if (writePaused(capacity, request.method, route.path)) {
              throw new Problem(503, "service-paused", pausedDetail(capacity));
            }
            await authorize(context, route, { key: apiKey, skipCsrf: isSignatureWebhook, rateClass });
          }
          const response = await route.handler(context);
          if (response instanceof PageInParts) {
            const { body, sent } = response.stream();
            send(context.finalize(context.respondWith(body)));
            await sent;
            return null;
          }
          return context.finalize(response instanceof Response ? response : context.respond(response));
        } catch (error) {
          if (error instanceof DatabaseUnavailable) throw error;
          const problem = problemFor(error, health);
          const retryAfter = retryAfterOf(problem);
          if (retryAfter) context.headers.set("Retry-After", retryAfter);
          const failure = {
            traceId: context.traceId,
            method: request.method,
            route: route.path,
            code: problem.code,
            status: problem.status,
          };
          if (securityProblemCodes.has(problem.code)) logSecurityEvent(failure);
          // A database behind the migrations is told to the user as a conflict, and still logged for the operator.
          if (problem.status >= 500 || pendingUpdateDetail(error))
            logFailure("Forge API request failed", failure, error);
          context.headers.set("Content-Type", "application/problem+json; charset=utf-8");
          return context.finalize(context.respond(problemBody(problem, pathname, context.traceId), problem.status));
        }
      }),
    );
  } catch (error) {
    const problem = new Problem(
      503,
      "service-unavailable",
      health ? "Database connectivity check failed." : "Forge is temporarily unavailable.",
    );
    const response = refuse(request, route.path, problem, { "Retry-After": "5" });
    logFailure(
      "Forge database connection failed",
      {
        traceId: response.headers.get("X-Correlation-ID") ?? "",
        method: request.method,
        route: route.path,
        code: problem.code,
        status: problem.status,
      },
      error instanceof DatabaseUnavailable ? error.cause : error,
    );
    return response;
  }
}
