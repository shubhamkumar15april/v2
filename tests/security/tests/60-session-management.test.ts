import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assertNoInternals, assertProblem } from "../src/assertions.ts";
import { config, isHttps, needsCredentials } from "../src/config.ts";
import { cookieLine, SecurityClient } from "../src/http-client.ts";

/** Session management and authentication (ASVS V2, V3): cookie flags, logout, generic errors, no secrets in bodies. */
describe("Session management", () => {
  it("the CSRF cookie is HttpOnly, SameSite=Lax and scoped to the site", async () => {
    const client = new SecurityClient();
    const session = await client.prime();
    assert.equal(session.body?.authenticated, false);
    const line = cookieLine(session, "forge_csrf");
    assert.ok(line, "GET /session sets forge_csrf");
    assert.match(line, /HttpOnly/i);
    assert.match(line, /SameSite=Lax/i);
    assert.match(line, /Path=\//i);
    if (isHttps) assert.match(line, /Secure/i);
  });

  it("a made-up session cookie is not accepted", async () => {
    const client = new SecurityClient();
    client.cookies.set("forge_session", "A".repeat(43));
    const result = await client.get("/api/v1/members?limit=1");
    assertProblem(result, 401);
  });

  describe("with an account", { skip: needsCredentials }, () => {
    it("sign-in sets a hardened session cookie and returns no secrets", async () => {
      const client = new SecurityClient();
      const login = await client.signIn();
      assert.equal(login.status, 200, login.text);
      const line = cookieLine(login, "forge_session");
      assert.ok(line, "sign-in sets forge_session");
      assert.match(line, /HttpOnly/i);
      assert.match(line, /SameSite=(Lax|Strict)/i);
      if (isHttps) assert.match(line, /Secure/i);
      const raw = client.cookies.get("forge_session") ?? "";
      assert.ok(raw.length >= 32, "session tokens are long random values");
      assert.ok(!login.text.includes(raw), "the session token never appears in a response body");
      assert.doesNotMatch(
        login.text,
        /"(password|passwordHash|hash)"\s*:|\$argon2|\$2[aby]\$/i,
        "no credential material in the response",
      );
    });

    it("logout revokes the session server-side (a replayed cookie is refused)", async () => {
      const client = new SecurityClient();
      assert.equal((await client.signIn()).status, 200);
      const stolen = client.cookies.get("forge_session") ?? "";
      assert.equal((await client.get("/api/v1/members?limit=1")).status, 200);
      assert.equal((await client.post("/api/v1/auth/logout")).status < 300, true);
      const replay = new SecurityClient();
      replay.cookies.set("forge_session", stolen);
      assertProblem(await replay.get("/api/v1/members?limit=1"), 401);
    });

    it("errors do not reveal whether an account exists", async () => {
      const client = new SecurityClient();
      await client.prime();
      const unknown = await client.post("/api/v1/auth/login", {
        email: "nobody-here@forge.invalid",
        password: "Wrong-password-1",
      });
      const known = await client.post("/api/v1/auth/login", { email: config.email, password: "Wrong-password-1" });
      assertProblem(unknown, 401, "invalid-credentials");
      assertProblem(known, 401, "invalid-credentials");
      assert.equal(unknown.body?.detail, known.body?.detail);
    });

    it("signed-in callers still get strict input handling and clean 404s", async () => {
      const client = new SecurityClient();
      assert.equal((await client.signIn()).status, 200);
      assertProblem(await client.get("/api/v1/members?limit=1&debug=true"), 400, "validation-error");
      assertProblem(await client.get("/api/v1/members/mem_does_not_exist"), 404, "not-found");
      const sqlish = await client.get(`/api/v1/members?q=${encodeURIComponent("' OR 1=1 --")}&limit=5`);
      assert.equal(sqlish.status, 200, "search text is data, not SQL");
      assertNoInternals(sqlish);
    });
  });
});
