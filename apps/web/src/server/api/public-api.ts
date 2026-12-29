import "server-only";
import { effectivePermissions } from "@/shared/lib/permissions";
import { permissionMode } from "../domain/permissions";
import type { NextRequest } from "next/server";
import type { Session } from "../domain/access";
import { hash } from "../platform/crypto";
import type { Context, Route } from "./context";
import { Problem } from "../domain/problem";

/**
 * The public API: the operations of /api/v1 that a program may call with an API key (docs/architecture/api-platform.md).
 * Everything is internal until its route says `publicApi`, and a key needs the scope named there. A key acts for one
 * branch with the reception role, so an owner's or manager's operation stays closed even if it were marked by mistake.
 * Mirrored by `ApiKeyAuthenticator` and `PublicApi` in .NET.
 */

/** Scopes a key can be given, with what they allow. Empty until the owner approves the first operations. */
export const publicScopes = new Map<string, string>();

export const apiKeyPrefix = "frg_key_";
export const apiKeyUserPrefix = "api-key:";
const shape = /^frg_key_[\w-]{43}$/;

/** The key a request presents, or null. Another kind of Authorization header is not ours and is ignored. */
export function presentedKey(request: Pick<NextRequest, "headers">): string | null {
  const [, value] = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization")?.trim() ?? "") ?? [];
  return value?.startsWith(apiKeyPrefix) ? value : null;
}

export const hasKeyShape = (key: string): boolean => shape.test(key);

export const invalidKeyProblem = () =>
  new Problem(401, "invalid-api-key", "The API key is not valid, has expired or was revoked.");

export const notPublicProblem = () =>
  new Problem(403, "operation-not-public", "This operation is not part of the public API.");

interface KeyRow {
  id: string;
  name: string;
  scopes: string[];
  requestsPerMinute: number;
  requestsPerDay: number;
  expiresAt: Date;
  branchId: string;
  branchName: string;
  branchCurrency: string;
  branchTimeZone: string;
  branchClosed: boolean;
}

/**
 * Finds the key, counts the request against its minute limit and daily quota, and checks its scope. The count is one
 * row in PostgreSQL, so the limits hold across every API instance.
 */
export async function authenticateKey(context: Context, route: Route, key: string): Promise<void> {
  const row = await context.db.one<KeyRow>(
    `
    SELECT k.id, k.name, k.scopes, k.requests_per_minute AS "requestsPerMinute", k.requests_per_day AS "requestsPerDay",
      k.expires_at AS "expiresAt", b.id AS "branchId", b.name AS "branchName", b.currency AS "branchCurrency",
      b.time_zone AS "branchTimeZone",
      EXISTS(SELECT 1 FROM forge.settings c WHERE c.branch_id=b.id AND c.key='closure') AS "branchClosed"
    FROM forge.api_keys k JOIN forge.branches b ON b.id=k.branch_id
    WHERE (k.secret_hash=$1 OR (k.previous_secret_hash=$1 AND k.previous_expires_at>now()))
      AND k.revoked_at IS NULL AND k.expires_at>now()
  `,
    [hash(key)],
  );
  if (!row) throw invalidKeyProblem();
  const requestsToday = await countRequest(context, row);
  const scope = route.publicApi?.scope;
  if (scope && !row.scopes.includes(scope)) {
    throw new Problem(403, "insufficient-scope", `This API key needs the scope ${scope}.`);
  }
  const { id, name, scopes, requestsPerMinute, requestsPerDay, ...branch } = row;
  context.session = {
    ...branch,
    id: "",
    userId: `${apiKeyUserPrefix}${id}`,
    role: "reception",
    displayName: name,
    email: "",
    mustChangePassword: false,
    memberId: null,
    trainerId: null,
    authUserId: "",
    authSessionId: "",
    // A key works like the front desk of its branch, with nothing switched on or off.
    permissions: new Set(
      effectivePermissions(permissionMode(), "reception", [{ role: "reception", branchId: row.branchId, changes: {} }]),
    ),
    apiKey: { id, name, scopes, requestsPerMinute, requestsPerDay, requestsToday },
  } satisfies Session;
}

/** Refused requests do not use up the daily quota, unless the quota itself is what refuses them. */
async function countRequest(context: Context, key: KeyRow): Promise<number> {
  const used = (await context.db.one<{ requests: number; minuteRequests: number; minuteLeft: number; dayLeft: number }>(
    `
    INSERT INTO forge.api_key_usage AS u (api_key_id,day,requests,refused,minute,minute_requests)
    VALUES ($1,(now() AT TIME ZONE 'UTC')::date,1,0,date_trunc('minute',now()),1)
    ON CONFLICT (api_key_id,day) DO UPDATE SET
      minute=excluded.minute,
      minute_requests=CASE WHEN u.minute=excluded.minute THEN u.minute_requests+1 ELSE 1 END,
      requests=u.requests+CASE WHEN u.minute=excluded.minute AND u.minute_requests>=$2 THEN 0 ELSE 1 END,
      refused=u.refused+CASE WHEN u.minute=excluded.minute AND u.minute_requests>=$2 THEN 1 ELSE 0 END
    RETURNING requests, minute_requests AS "minuteRequests",
      ceil(extract(epoch FROM date_trunc('minute',now())+interval '1 minute'-now()))::int AS "minuteLeft",
      ceil(extract(epoch FROM date_trunc('day',now() AT TIME ZONE 'UTC')+interval '1 day'-(now() AT TIME ZONE 'UTC')))::int
        AS "dayLeft"
  `,
    [key.id, key.requestsPerMinute],
  ))!;
  context.headers.set("RateLimit-Limit", String(key.requestsPerMinute));
  context.headers.set("RateLimit-Remaining", String(Math.max(0, key.requestsPerMinute - used.minuteRequests)));
  context.headers.set("RateLimit-Reset", String(used.minuteLeft));
  if (used.minuteRequests > key.requestsPerMinute) {
    // A few seconds of spread, so that clients refused together do not all come back in the same second.
    context.headers.set("Retry-After", String(used.minuteLeft + Math.floor(Math.random() * 5)));
    throw new Problem(429, "rate-limit-exceeded", "This API key has reached its requests a minute. Try again shortly.");
  }
  if (used.requests > key.requestsPerDay) {
    context.headers.set("Retry-After", String(used.dayLeft + Math.floor(Math.random() * 60)));
    throw new Problem(429, "rate-limit-exceeded", "This API key has used its requests for today (UTC).");
  }
  return used.requests;
}
