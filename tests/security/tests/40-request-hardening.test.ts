import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { assertNoInternals, assertProblem } from "../src/assertions.ts";
import { SecurityClient } from "../src/http-client.ts";

/** Input handling at the edge (ASVS V5, API Security Top 10 API8): malformed requests fail closed with clean problems. */
describe("Request hardening", () => {
  const client = new SecurityClient();

  before(async () => {
    await client.prime();
  });

  it("forbids HTTP method override headers", async () => {
    for (const header of ["X-HTTP-Method-Override", "X-Method-Override", "X-HTTP-Method"]) {
      const result = await client.get("/api/v1/health", { headers: { [header]: "DELETE" } });
      assertProblem(result, 400, "method-override-forbidden");
    }
  });

  it("rejects NUL bytes in the path", async () => {
    const result = await client.get("/api/v1/members/abc%00def");
    assert.equal(result.status, 400);
    assertNoInternals(result);
  });

  it("rejects path parameters carrying markup, quotes or excessive length", async () => {
    for (const id of ["%3Cscript%3E", "a%22b", "x%27%20OR%20%271%27%3D%271", "a".repeat(129)]) {
      assertProblem(await client.get(`/api/v1/members/${id}`), 400, "validation-error");
    }
  });

  it("answers unknown operations with a generic 404 problem", async () => {
    const result = await client.get("/api/v1/../../etc/passwd");
    assert.ok([400, 404].includes(result.status), `unexpected ${result.status}`);
    const unknown = await client.get("/api/v1/definitely/not/an/operation");
    assertProblem(unknown, 404, "not-found");
    assert.ok(unknown.headers.get("x-correlation-id"), "problems carry a correlation id for support");
  });

  it("rejects non-JSON and malformed JSON bodies without leaking parser internals", async () => {
    const wrongType = await client.request("POST", "/api/v1/auth/login", {
      body: "email=a&password=b",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
    });
    assertProblem(wrongType, 415, "unsupported-media-type");
    assertProblem(await client.post("/api/v1/auth/login", "{not json"), 400, "validation-error");
  });

  it("rejects prototype-pollution keys in JSON bodies", async () => {
    const result = await client.post(
      "/api/v1/auth/login",
      '{"__proto__":{"admin":true},"email":"x@forge.invalid","password":"x"}',
    );
    assertProblem(result, 400, "validation-error");
  });

  it("rejects oversized JSON bodies", async () => {
    const result = await client.post("/api/v1/auth/login", {
      email: "x@forge.invalid",
      password: "x",
      pad: "a".repeat(300_000),
    });
    assert.ok([400, 413].includes(result.status), `expected 400/413, got ${result.status}`);
    assertNoInternals(result);
  });
});
