import { created, identify, type Context, type Route } from "../api/context";
import { integer, json, queryKeys, string, type Data } from "../api/input";
import { conflict, invalid, missing } from "../domain/problem";
import { apiKeyPrefix, publicScopes } from "../api/public-api";
import { owners } from "../domain/access";
import { hash, id, token } from "../platform/crypto";
import { insert } from "../platform/postgres";
import { audit } from "../services/audit";
import { verifyOwnerStepUp } from "./identity/mfa";

/** Limits an owner can choose within. Keep equal to `ApiKeyRules` in .NET. */
const rules = { perMinute: 60, maxPerMinute: 600, perDay: 10_000, maxPerDay: 100_000, days: 365, active: 20 };

const columns = `
  k.id, k.name, k.key_hint AS "keyHint", k.scopes, k.requests_per_minute AS "requestsPerMinute",
  k.requests_per_day AS "requestsPerDay", k.created_at AS "createdAt", k.expires_at AS "expiresAt",
  k.revoked_at AS "revokedAt",
  CASE WHEN k.previous_expires_at>now() THEN k.previous_expires_at END AS "previousKeyUntil",
  CASE WHEN k.revoked_at IS NOT NULL THEN 'revoked' WHEN k.expires_at<=now() THEN 'expired' ELSE 'active' END AS status,
  u.last_used AS "lastUsedAt", coalesce(u.today,0)::int AS "requestsToday",
  coalesce(u.refused_today,0)::int AS "refusedToday", coalesce(u.month,0)::int AS "requestsLast30Days"`;

/** Requests past the daily quota were refused, so they count there and not as served. */
const usage = `
  LEFT JOIN LATERAL (
    SELECT max(minute) AS last_used,
      sum(least(requests,k.requests_per_day)) FILTER (WHERE day=d.today) AS today,
      sum(refused+greatest(0,requests-k.requests_per_day)) FILTER (WHERE day=d.today) AS refused_today,
      sum(least(requests,k.requests_per_day)) FILTER (WHERE day>d.today-30) AS month
    FROM forge.api_key_usage, (SELECT (now() AT TIME ZONE 'UTC')::date AS today) d
    WHERE api_key_id=k.id
  ) u ON true`;

async function listKeys(context: Context) {
  queryKeys(context, []);
  const items = await context.db.rows(
    `SELECT ${columns} FROM forge.api_keys k ${usage} WHERE k.branch_id=$1 ORDER BY k.created_at DESC, k.id LIMIT 200`,
    [identify(context).branchId],
  );
  return { items, scopes: [...publicScopes].map(([name, description]) => ({ name, description })) };
}

const readKey = (context: Context, keyId: string) =>
  context.db.one(`SELECT ${columns} FROM forge.api_keys k ${usage} WHERE k.branch_id=$1 AND k.id=$2`, [
    identify(context).branchId,
    keyId,
  ]);

function chosenScopes(value: unknown): string[] {
  if (value == null) return [];
  if (!Array.isArray(value)) invalid("scopes must be a list.");
  const unknown = value.find((scope) => typeof scope !== "string" || !publicScopes.has(scope));
  if (unknown !== undefined) invalid("scopes holds a scope that does not exist.");
  return [...new Set(value as string[])].sort();
}

const chosen = (body: Data, field: string, fallback: number, max: number, min = 1) =>
  body[field] == null ? fallback : integer(body[field], field, min, max);

/** The key is in this answer only. No Idempotency-Key: that would store the answer, and the key with it. */
async function createKey(context: Context) {
  const actor = identify(context);
  const body = await json(context);
  const name = string(body.name, "name", 100);
  const scopes = chosenScopes(body.scopes);
  const perMinute = chosen(body, "requestsPerMinute", rules.perMinute, rules.maxPerMinute);
  const perDay = chosen(body, "requestsPerDay", rules.perDay, rules.maxPerDay);
  const days = chosen(body, "expiresInDays", rules.days, rules.days);
  await verifyOwnerStepUp(context, body, "api_key.create");
  const secret = `${apiKeyPrefix}${token()}`;
  const keyId = id("ak");
  await context.db.transaction(async () => {
    await context.db.rows("SELECT pg_advisory_xact_lock(hashtext($1))", [`forge-api-keys:${actor.branchId}`]);
    const active = await context.db.one<{ total: number }>(
      "SELECT count(*)::int AS total FROM forge.api_keys WHERE branch_id=$1 AND revoked_at IS NULL AND expires_at>now()",
      [actor.branchId],
    );
    if ((active?.total ?? 0) >= rules.active)
      conflict(`A branch can have ${rules.active} API keys. Revoke one that is no longer used.`);
    const now = new Date();
    await insert(context.db, "api_keys", {
      id: keyId,
      branch_id: actor.branchId,
      name,
      key_hint: secret.slice(0, apiKeyPrefix.length + 4),
      secret_hash: hash(secret),
      scopes,
      requests_per_minute: perMinute,
      requests_per_day: perDay,
      expires_at: new Date(now.getTime() + days * 86_400_000),
      created_by: actor.userId,
      created_at: now,
      updated_at: now,
    });
    await audit(context, "api_key.created", "api_key", keyId, { name, scopes: scopes.join(",") });
  });
  return created(context, "/api-keys", { key: await readKey(context, keyId), secret });
}

/** A new key with the same name, scopes and limits. The old one can go on working for a while. */
async function rotateKey(context: Context) {
  const actor = identify(context);
  const keyId = context.params.id!;
  const body = await json(context);
  const hours = chosen(body, "keepOldForHours", 24, 72, 0);
  await verifyOwnerStepUp(context, body, "api_key.rotate");
  const secret = `${apiKeyPrefix}${token()}`;
  await context.db.transaction(async () => {
    const key = await context.db.one<{ active: boolean }>(
      "SELECT revoked_at IS NULL AND expires_at>now() AS active FROM forge.api_keys WHERE branch_id=$1 AND id=$2 FOR UPDATE",
      [actor.branchId, keyId],
    );
    if (!key) missing("API key not found.");
    if (!key.active) conflict("This API key has expired or was revoked. Create a new one.");
    await context.db.rows(
      `UPDATE forge.api_keys SET secret_hash=$3, key_hint=$4, updated_at=now(),
         previous_secret_hash=CASE WHEN $5::int>0 THEN secret_hash END,
         previous_expires_at=CASE WHEN $5::int>0 THEN now()+make_interval(hours=>$5::int) END
       WHERE branch_id=$1 AND id=$2`,
      [actor.branchId, keyId, hash(secret), secret.slice(0, apiKeyPrefix.length + 4), hours],
    );
    await audit(context, "api_key.rotated", "api_key", keyId, { keepOldForHours: hours });
  });
  return { key: await readKey(context, keyId), secret };
}

/** Stops a key at once. No password is asked: stopping a leaked key must be quick. Repeating it changes nothing. */
async function revokeKey(context: Context) {
  const actor = identify(context);
  const keyId = context.params.id!;
  await context.db.transaction(async () => {
    const key = await context.db.one<{ revoked: boolean }>(
      "SELECT revoked_at IS NOT NULL AS revoked FROM forge.api_keys WHERE branch_id=$1 AND id=$2 FOR UPDATE",
      [actor.branchId, keyId],
    );
    if (!key) missing("API key not found.");
    if (key.revoked) return;
    await context.db.rows(
      `UPDATE forge.api_keys SET revoked_at=now(), updated_at=now(), previous_secret_hash=NULL, previous_expires_at=NULL
       WHERE branch_id=$1 AND id=$2`,
      [actor.branchId, keyId],
    );
    await audit(context, "api_key.revoked", "api_key", keyId);
  });
  return readKey(context, keyId);
}

/** What the calling key is and may do: the first call a client makes. */
async function currentKey(context: Context) {
  queryKeys(context, []);
  const { apiKey, branchId, branchName, branchCurrency, branchTimeZone, expiresAt } = identify(context);
  return { ...apiKey!, branchId, branchName, currency: branchCurrency, timeZone: branchTimeZone, expiresAt };
}

export const apiKeyRoutes: Route[] = [
  { method: "GET", path: "/api-keys", access: owners, handler: listKeys },
  { method: "POST", path: "/api-keys", access: owners, handler: createKey },
  { method: "GET", path: "/api-keys/current", access: "api-key", publicApi: { scope: null }, handler: currentKey },
  { method: "POST", path: "/api-keys/{id}/rotate", access: owners, handler: rotateKey },
  { method: "DELETE", path: "/api-keys/{id}", access: owners, handler: revokeKey },
];
