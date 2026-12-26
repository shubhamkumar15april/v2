// API keys on a real database, through the real request path: what a key opens, its limits, and how it ends.
import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/platform/supabase-auth", () => import("./support/fake-auth"));

import { dispatch } from "@/server/api/dispatch";
import { publicScopes } from "@/server/api/public-api";
import { routes } from "@/server/api/registry";
import { clearBurstThrottle } from "@/server/features/identity/credentials";
import { hash } from "@/server/platform/crypto";
import type { Body, Client } from "./support/client";
import { useAuthDatabase } from "./support/fake-auth";
import { fakeFetch } from "./support/fake-outside";
import { setUpGym } from "./support/gym";
import { createTestDatabase, hasTestServer, type TestDatabase } from "./support/test-database";

const password = `Test-${randomBytes(12).toString("base64url")}`;
const route = (method: string, path: string) => routes.find((r) => r.method === method && r.path === path)!;

async function withKey(key: string, method: string, path: string, body?: unknown, extra: Record<string, string> = {}) {
  const response = await dispatch(
    new NextRequest(`http://localhost:3000/api/v1${path}`, {
      method,
      headers: { host: "localhost:3000", authorization: `Bearer ${key}`, "content-type": "application/json", ...extra },
      ...(method === "GET" ? {} : { body: JSON.stringify(body ?? {}) }),
    }),
  );
  const answer = (await response.json()) as Body;
  return { status: response.status, code: answer.type?.split("/").pop(), body: answer, headers: response.headers };
}

describe.skipIf(!hasTestServer())("API keys", { timeout: 60_000 }, () => {
  let database: TestDatabase;
  let owner: Client;
  let branchId: string;

  const newKey = (over: Record<string, unknown> = {}) =>
    owner.ok("POST", "/api-keys", { name: "Website", currentPassword: password, ...over });

  beforeAll(async () => {
    vi.stubEnv("FORGE_APP_SECRET", randomBytes(32).toString("base64url"));
    vi.stubGlobal("fetch", fakeFetch);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    database = await createTestDatabase();
    useAuthDatabase(database);
    ({ owner, branchId } = await setUpGym(database, password));
    // As if the owner had approved these operations: nothing but /api-keys/current is open in the product.
    publicScopes.set("members:read", "Read members").set("leads:write", "Add leads").set("audit:read", "Never valid");
    route("GET", "/members").publicApi = { scope: "members:read" };
    route("POST", "/leads").publicApi = { scope: "leads:write" };
    route("GET", "/audit").publicApi = { scope: "audit:read" };
  }, 60_000);

  afterAll(async () => {
    await database?.drop();
  });

  beforeEach(() => clearBurstThrottle());

  it("is shown once and stored only as a hash", async () => {
    const { key, secret } = await newKey({ scopes: ["members:read"] });
    expect(secret).toMatch(/^frg_key_[\w-]{43}$/);
    expect(key).toMatchObject({ status: "active", scopes: ["members:read"], requestsPerMinute: 60, requestsToday: 0 });
    expect(secret.startsWith(key.keyHint)).toBe(true);
    const list = await owner.send("GET", "/api-keys");
    expect(list.text).not.toContain(secret);
    expect(list.text).not.toContain(hash(secret));
    const [row] = await database.admin(`SELECT row_to_json(k)::text AS row FROM forge.api_keys k WHERE id='${key.id}'`);
    expect(String(row!.row)).toContain(hash(secret));
    expect(String(row!.row)).not.toContain(secret);
  });

  it("needs the owner's password, a known scope and a limit in range", async () => {
    expect((await owner.send("POST", "/api-keys", { name: "x" })).status).toBeGreaterThanOrEqual(400);
    const bad = async (over: object) =>
      (await owner.send("POST", "/api-keys", { name: "x", currentPassword: password, ...over })).status;
    expect(await bad({ scopes: ["everything"] })).toBe(422);
    expect(await bad({ requestsPerMinute: 100_000 })).toBe(422);
    expect(await bad({ expiresInDays: 0 })).toBe(422);
  });

  it("says what it is, acts for its own branch, and opens only its scopes", async () => {
    const { key, secret } = await newKey({ scopes: ["members:read"] });
    const current = await withKey(secret, "GET", "/api-keys/current");
    expect(current.body).toMatchObject({ id: key.id, branchId, scopes: ["members:read"], requestsToday: 1 });
    expect(current.headers.get("ratelimit-limit")).toBe("60");
    expect(current.headers.get("access-control-allow-origin")).toBeNull();

    expect((await withKey(secret, "GET", "/members?limit=1")).status).toBe(200);
    expect(await withKey(secret, "POST", "/leads")).toMatchObject({ status: 403, code: "insufficient-scope" });
    expect(await withKey(secret, "GET", "/plans")).toMatchObject({ status: 403, code: "operation-not-public" });
    expect(await withKey(secret, "GET", "/members", undefined, { "x-forge-branch": "br_other" })).toMatchObject({
      status: 409,
      code: "branch-changed",
    });
  });

  it("cannot use an owner's operation even when it is opened by mistake", async () => {
    const { secret } = await newKey({ scopes: ["audit:read"] });
    expect(await withKey(secret, "GET", "/audit")).toMatchObject({ status: 403, code: "forbidden" });
  });

  it("writes without a cookie or CSRF token, and the audit log names the key", async () => {
    const { key, secret } = await newKey({ scopes: ["leads:write"] });
    const lead = {
      firstName: "Asha",
      lastName: "Rao",
      phone: "9812345678",
      email: "asha@example.test",
      source: "website",
    };
    const answer = await withKey(secret, "POST", "/leads", lead, { "idempotency-key": "key-0000000000000001" });
    expect(answer.status, JSON.stringify(answer.body)).toBe(201);
    const [row] = await database.admin(
      "SELECT actor_role,actor_user_id FROM forge.audit_events WHERE action='lead.created'",
    );
    expect(row).toEqual({ actor_role: "api-key", actor_user_id: `api-key:${key.id}` });
    expect((await owner.send("GET", "/audit")).status).toBe(200);
  });

  it("is not a way in for a signed-in person, nor a session for a program", async () => {
    expect(await owner.send("GET", "/api-keys/current")).toMatchObject({ status: 401 });
    const response = await dispatch(
      new NextRequest("http://localhost:3000/api/v1/members", {
        headers: { host: "localhost:3000", authorization: "Bearer something-else" },
      }),
    );
    expect(response.status).toBe(401);
    expect(await withKey(`frg_key_${"a".repeat(43)}`, "GET", "/members")).toMatchObject({
      status: 401,
      code: "invalid-api-key",
    });
    expect(await withKey("frg_key_short", "GET", "/members")).toMatchObject({ status: 401, code: "invalid-api-key" });
  });

  it("stops at its limit a minute, also when requests arrive together", async () => {
    const { key, secret } = await newKey({ requestsPerMinute: 5 });
    // Twelve in one go; the minute may turn over once on the way, so up to ten can pass.
    const answers = await Promise.all(Array.from({ length: 12 }, () => withKey(secret, "GET", "/api-keys/current")));
    const passed = answers.filter((a) => a.status === 200).length;
    const refused = answers.filter((a) => a.status === 429);
    expect(passed).toBeGreaterThanOrEqual(5);
    expect(passed).toBeLessThanOrEqual(10);
    expect(passed + refused.length).toBe(12);
    expect(Number(refused[0]!.headers.get("retry-after"))).toBeGreaterThan(0);
    const mine = (await owner.ok("GET", "/api-keys")).items.find((k: Body) => k.id === key.id);
    expect(mine).toMatchObject({ requestsToday: passed, refusedToday: refused.length });
    expect(mine.lastUsedAt).toBeTruthy();
  });

  it("stops at its daily quota until the next day", async () => {
    const { secret } = await newKey({ requestsPerDay: 2 });
    const statuses = [];
    for (let i = 0; i < 3; i++) statuses.push((await withKey(secret, "GET", "/api-keys/current")).status);
    expect(statuses).toEqual([200, 200, 429]);
  });

  it("can be replaced with an overlap, revoked at once, and expires", async () => {
    const { key, secret } = await newKey();
    const status = async (value: string) => (await withKey(value, "GET", "/api-keys/current")).status;
    const next = await owner.ok("POST", `/api-keys/${key.id}/rotate`, {
      currentPassword: password,
      keepOldForHours: 1,
    });
    expect([await status(secret), await status(next.secret)]).toEqual([200, 200]);
    const last = await owner.ok("POST", `/api-keys/${key.id}/rotate`, {
      currentPassword: password,
      keepOldForHours: 0,
    });
    expect([await status(secret), await status(next.secret), await status(last.secret)]).toEqual([401, 401, 200]);

    expect((await owner.ok("DELETE", `/api-keys/${key.id}`)).status).toBe("revoked");
    expect(await status(last.secret)).toBe(401);
    expect((await owner.send("DELETE", `/api-keys/${key.id}`)).status).toBe(200);
    expect((await owner.send("POST", `/api-keys/${key.id}/rotate`, { currentPassword: password })).status).toBe(409);

    const old = await newKey();
    await database.admin(`UPDATE forge.api_keys SET expires_at=now()-interval '1 second' WHERE id='${old.key.id}'`);
    expect(await status(old.secret)).toBe(401);
  });

  it("finds a key by index", async () => {
    await database.admin("SET enable_seqscan=off");
    const plan = await database.admin(
      "EXPLAIN SELECT 1 FROM forge.api_keys WHERE secret_hash='x' OR (previous_secret_hash='x' AND previous_expires_at>now())",
    );
    expect(JSON.stringify(plan)).toContain("IX_api_keys_secret_hash");
    expect(JSON.stringify(plan)).toContain("IX_api_keys_previous_secret_hash");
  });
});
