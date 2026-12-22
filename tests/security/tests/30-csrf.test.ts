import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { assertProblem } from "../src/assertions.ts";
import { SecurityClient } from "../src/http-client.ts";

/**
 * Double-submit CSRF protection (ASVS V4.2.2 / V13): unsafe methods need the signed token from GET /session, a
 * matching forge_csrf cookie and a same-origin request. Each case removes exactly one of these.
 */
describe("CSRF protection", () => {
  const client = new SecurityClient();
  const login = { email: "csrf-probe@forge.invalid", password: "not-a-real-password" };

  before(async () => {
    const session = await client.prime();
    assert.equal(session.status, 200);
    assert.match(client.csrfToken, /^[\w-]{20,}$/, "GET /session hands out a CSRF token");
  });

  it("rejects a write without the token header", async () => {
    assertProblem(await client.post("/api/v1/auth/login", login, { csrf: false }), 403, "csrf-validation-failed");
  });

  it("rejects a forged token", async () => {
    const result = await client.post("/api/v1/auth/login", login, { headers: { "X-CSRF-TOKEN": "A".repeat(43) } });
    assertProblem(result, 403, "csrf-validation-failed");
  });

  it("rejects a valid token without its cookie", async () => {
    const stranger = new SecurityClient();
    stranger.csrfToken = client.csrfToken;
    assertProblem(await stranger.post("/api/v1/auth/login", login), 403, "csrf-validation-failed");
  });

  it("rejects a cross-site Origin even with a valid token", async () => {
    const result = await client.post("/api/v1/auth/login", login, { headers: { Origin: "https://evil.example" } });
    assertProblem(result, 403, "csrf-validation-failed");
  });

  it("rejects requests the browser marks as cross-site", async () => {
    const result = await client.post("/api/v1/auth/login", login, { headers: { "Sec-Fetch-Site": "cross-site" } });
    assertProblem(result, 403, "csrf-validation-failed");
  });

  it("accepts a same-origin write that carries the token (then fails on the credentials, not on CSRF)", async () => {
    const result = await client.post("/api/v1/auth/login", login);
    assertProblem(result, 401, "invalid-credentials");
  });
});
