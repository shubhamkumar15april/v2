import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { routes } from "@/server/api/registry";
import { createRouteMatcher } from "@/server/api/router";
import { apiGate, matchOperation, PUBLIC_OPERATIONS } from "../../../worker/api-gate";
// @ts-expect-error plain ESM build script without types
import { renderEdgeRoutes } from "../../../scripts/gen-edge-routes.mjs";

const token = "a".repeat(43);
const session = `forge_session=${"b".repeat(43)}; forge_csrf=${token}`;

const req = (path: string, init: RequestInit = {}) => new Request(`https://forge.example${path}`, init);

async function expectProblem(response: Response | null, status: number, code: string, detail?: string) {
  expect(response).not.toBeNull();
  expect(response!.status).toBe(status);
  expect(response!.headers.get("content-type")).toContain("application/problem+json");
  expect(response!.headers.get("cache-control")).toContain("no-store");
  const body = (await response!.json()) as Record<string, unknown>;
  expect(body.type).toBe(`https://forge.invalid/problems/${code}`);
  expect(body.traceId).toBe(response!.headers.get("x-correlation-id"));
  if (detail) expect(body.detail).toBe(detail);
}

const write = (path: string, headers: Record<string, string> = {}) =>
  req(path, {
    method: "POST",
    body: "{}",
    headers: { Cookie: session, Origin: "https://forge.example", "X-CSRF-TOKEN": "c".repeat(43), ...headers },
  });

describe("edge route table", () => {
  it("matches packages/api-contract/openapi.json (run npm run gen:api)", () => {
    const contract = JSON.parse(readFileSync(resolve("../../packages/api-contract/openapi.json"), "utf8"));
    expect(readFileSync(resolve("worker/api-routes.ts"), "utf8")).toBe(renderEdgeRoutes(contract));
  });

  it("treats exactly the BFF's public routes as public", () => {
    const bffPublic = routes
      .filter((route) => route.access === "public")
      .map((route) => `${route.method} ${route.path}`);
    expect([...PUBLIC_OPERATIONS].sort()).toEqual([...new Set(bffPublic)].sort());
  });

  it("resolves every contract path to the same operation as the BFF router", () => {
    const bff = createRouteMatcher(routes);
    for (const route of routes) {
      for (const method of [route.method, "HEAD", "PATCH"]) {
        const segments = route.path
          .slice(1)
          .split("/")
          .map((part) => (part.startsWith("{") ? "x_1" : part));
        expect(matchOperation(method, segments)?.template ?? null, `${method} ${route.path}`).toBe(
          bff(method, segments)?.route.path ?? null,
        );
      }
    }
  });

  it("prefers literal segments like the BFF router", () => {
    expect(matchOperation("GET", ["members", "abc"])?.template).toBe("/members/{id}");
    expect(matchOperation("HEAD", ["health"])?.template).toBe("/health");
    expect(matchOperation("GET", ["nope"])).toBeNull();
  });
});

describe("edge gate", () => {
  it("lets a well-formed signed-in request through", () => {
    expect(apiGate(req("/api/v1/members", { headers: { Cookie: session } }), {})).toBeNull();
    expect(apiGate(write("/api/v1/leads"), {})).toBeNull();
  });

  it("lets public operations through without a session", () => {
    expect(apiGate(req("/api/v1/health"), {})).toBeNull();
    expect(apiGate(req("/api/v1/session"), {})).toBeNull();
    expect(apiGate(write("/api/v1/auth/login", { Cookie: `forge_csrf=${token}` }), {})).toBeNull();
    expect(apiGate(req("/api/v1/webhooks/payments/br_1", { method: "POST", body: "{}" }), {})).toBeNull();
  });

  it("leaves requests with an API key to the API, and nothing that only looks like one", async () => {
    const key = { Authorization: `Bearer frg_key_${"k".repeat(43)}` };
    expect(apiGate(req("/api/v1/members", { headers: key }), {})).toBeNull();
    expect(apiGate(req("/api/v1/leads", { method: "POST", headers: key, body: "{}" }), {})).toBeNull();
    for (const value of ["Bearer frg_key_short", `Basic frg_key_${"k".repeat(43)}`, "Bearer eyJhbGciOi"])
      await expectProblem(
        apiGate(req("/api/v1/members", { headers: { Authorization: value } }), {}),
        401,
        "unauthenticated",
      );
  });

  it("rejects method override headers", async () => {
    await expectProblem(
      apiGate(req("/api/v1/members", { headers: { "X-HTTP-Method-Override": "DELETE" } }), {}),
      400,
      "method-override-forbidden",
    );
  });

  it("rejects undecodable paths and NUL bytes", async () => {
    await expectProblem(apiGate(req("/api/v1/members/%E0%A4%A"), {}), 400, "invalid-path", "Invalid request path.");
    await expectProblem(apiGate(req("/api/v1/members/%00"), {}), 400, "invalid-path");
  });

  it("answers unknown operations with 404 without calling the API", async () => {
    await expectProblem(
      apiGate(req("/api/v1/does-not-exist"), {}),
      404,
      "not-found",
      "API operation could not be found.",
    );
    await expectProblem(
      apiGate(req("/api/v1/members", { method: "PUT", headers: { Cookie: session } }), {}),
      404,
      "not-found",
    );
  });

  it("rejects hostile path parameters", async () => {
    await expectProblem(
      apiGate(req("/api/v1/members/%3Cscript%3E", { headers: { Cookie: session } }), {}),
      400,
      "validation-error",
      "Invalid path parameter.",
    );
    await expectProblem(
      apiGate(req(`/api/v1/members/${"x".repeat(129)}`, { headers: { Cookie: session } }), {}),
      400,
      "validation-error",
    );
  });

  it("rejects cross-site and token-less writes before the API (CSRF pre-check)", async () => {
    const csrf = "The security token is missing or invalid. Refresh and retry.";
    await expectProblem(
      apiGate(write("/api/v1/leads", { Origin: "https://evil.example" }), {}),
      403,
      "csrf-validation-failed",
      csrf,
    );
    await expectProblem(
      apiGate(write("/api/v1/leads", { "Sec-Fetch-Site": "cross-site" }), {}),
      403,
      "csrf-validation-failed",
    );
    await expectProblem(
      apiGate(write("/api/v1/leads", { "X-CSRF-TOKEN": "short" }), {}),
      403,
      "csrf-validation-failed",
    );
    await expectProblem(
      apiGate(write("/api/v1/leads", { Cookie: `forge_session=${"b".repeat(43)}` }), {}),
      403,
      "csrf-validation-failed",
    );
    expect(
      apiGate(write("/api/v1/leads", { Origin: "https://admin.forge.example" }), {
        FORGE_ALLOWED_ORIGINS: "https://admin.forge.example",
      }),
    ).toBeNull();
  });

  it("rejects anonymous calls to protected operations with 401", async () => {
    await expectProblem(apiGate(req("/api/v1/members"), {}), 401, "unauthenticated", "Sign in to continue.");
    await expectProblem(
      apiGate(req("/api/v1/members", { headers: { Cookie: "forge_session=forged" } }), {}),
      401,
      "unauthenticated",
    );
  });

  it("rejects oversized bodies by Content-Length", async () => {
    await expectProblem(
      apiGate(write("/api/v1/leads", { "Content-Length": "300000" }), {}),
      413,
      "payload-too-large",
      "Request exceeds 256 KB limit.",
    );
  });

  it("ignores paths outside /api/v1", () => {
    expect(apiGate(req("/members"), {})).toBeNull();
  });
});
