import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { assertProblem } from "../src/assertions.ts";
import { config, contract, needsCredentials } from "../src/config.ts";
import { SecurityClient } from "../src/http-client.ts";
import { isPublic } from "../src/public-operations.ts";

const operations = Object.entries(contract.paths).flatMap(([path, item]) =>
  Object.entries(item).map(([method, op]) => ({
    method: method.toUpperCase(),
    path,
    open: op["x-forge-exposure"] === "public",
    served: config.backend === "dotnet" || op["x-forge-backend"] !== "dotnet",
  })),
);

/** A program with an API key: no cookies, no CSRF token, no browser origin. */
const call = (key: string, method: string, path: string, retryThrottled = true) =>
  new SecurityClient().request(method, path.replace(/\{[^}]+\}/g, "sec-probe-1"), {
    headers: { Authorization: `Bearer ${key}`, Origin: "" },
    body: method === "GET" ? undefined : {},
    retryThrottled,
  });

/** API keys (API Security Top 10 API2, API5): a key opens the operations marked public in the contract, and no other. */
describe("API keys", () => {
  it("a made-up key is refused, also on an operation that is open", async () => {
    const forged = `frg_key_${"a".repeat(43)}`;
    assertProblem(await call(forged, "GET", "/api/v1/api-keys/current"), 401, "invalid-api-key");
    assertProblem(await call("frg_key_short", "GET", "/api/v1/api-keys/current"), 401, "invalid-api-key");
    assertProblem(await call("not-one-of-ours", "GET", "/api/v1/members"), 401, "unauthenticated");
  });

  it("a key in the query string is not accepted", async () => {
    const result = await new SecurityClient().get(`/api/v1/api-keys/current?key=frg_key_${"a".repeat(43)}`);
    assertProblem(result, 401, "unauthenticated");
  });
});

describe("A valid API key", { skip: needsCredentials }, () => {
  const owner = new SecurityClient();
  let id = "";
  let secret = "";

  before(async () => {
    assert.equal((await owner.signIn()).status, 200, "the owner signs in");
    const made = await owner.post("/api/v1/api-keys", {
      name: "Security suite",
      currentPassword: config.password,
      requestsPerMinute: 600,
      expiresInDays: 1,
    });
    assert.equal(made.status, 201, made.text);
    ({ id } = made.body?.key as { id: string });
    secret = String(made.body?.secret);
  });

  after(async () => {
    if (id) await owner.request("DELETE", `/api/v1/api-keys/${id}`, { body: {} });
  });

  it("opens only what the contract marks public", async () => {
    const wrong: string[] = [];
    for (const { method, path, open, served } of operations) {
      if (open || !served || isPublic(method, path)) continue;
      const result = await call(secret, method, path);
      const code = String(result.body?.type).split("/").pop();
      if (result.status !== 403 || code !== "operation-not-public") wrong.push(`${method} ${path}: ${result.status}`);
    }
    assert.deepEqual(wrong, []);
    assert.ok(operations.filter((op) => !op.open).length > 100, "the contract was read");
  });

  it("answers with its limits, starts no session and allows no other origin", async () => {
    const result = await call(secret, "GET", "/api/v1/api-keys/current");
    assert.equal(result.status, 200, result.text);
    assert.equal(result.headers.get("ratelimit-limit"), "600");
    assert.equal(result.headers.get("access-control-allow-origin"), null);
    assert.ok(!result.setCookies.some((line) => line.startsWith("forge_session=")));
    assert.match(result.headers.get("cache-control") ?? "", /no-store/);
    assert.ok(!result.text.includes(secret));
  });

  it("is never shown again", async () => {
    const list = await owner.get("/api/v1/api-keys");
    assert.equal(list.status, 200);
    assert.ok(!list.text.includes(secret));
  });

  it("stops working the moment it is revoked", async () => {
    assert.equal((await owner.request("DELETE", `/api/v1/api-keys/${id}`, { body: {} })).status, 200);
    assertProblem(await call(secret, "GET", "/api/v1/api-keys/current"), 401, "invalid-api-key");
  });
});
