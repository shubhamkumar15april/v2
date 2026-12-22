import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { assertNoInternals, assertProblem } from "../src/assertions.ts";
import { config, contract } from "../src/config.ts";
import { SecurityClient } from "../src/http-client.ts";
import { isPublic, publicOperations } from "../src/public-operations.ts";

const methods = ["get", "post", "put", "patch", "delete"];
const operations = Object.entries(contract.paths).flatMap(([path, item]) =>
  Object.entries(item)
    .filter(([method]) => methods.includes(method))
    .map(([method, op]) => ({
      method: method.toUpperCase(),
      path,
      operationId: op.operationId ?? `${method} ${path}`,
      dotnetOnly: op["x-forge-backend"] === "dotnet",
    })),
);

/**
 * Broken authentication / function-level authorization (API Security Top 10 API2, API5): every operation in the HTTP
 * contract except the reviewed public list rejects an anonymous caller with 401. Writes carry a valid CSRF token so
 * the request reaches the authentication check instead of stopping at CSRF.
 */
describe("Access control: anonymous callers", () => {
  const client = new SecurityClient();

  before(async () => {
    await client.prime();
  });

  it("the public allowlist only names operations that exist in the contract", () => {
    for (const op of publicOperations) {
      assert.ok(contract.paths[op.path]?.[op.method.toLowerCase()], `${op.method} ${op.path} is not in openapi.json`);
    }
    assert.ok(operations.length > 100, "the contract was read");
  });

  for (const op of operations.filter((o) => !isPublic(o.method, o.path))) {
    it(`${op.operationId}: ${op.method} ${op.path} requires a session`, async () => {
      const path = op.path.replace(/\{[^}]+\}/g, "sec-probe-1");
      const result = await client.request(op.method, path, {
        body: op.method === "GET" || op.method === "DELETE" ? undefined : {},
        retryThrottled: true,
      });
      if (op.dotnetOnly && config.backend === "bff") {
        // Not served by the BFF: it must still refuse (404 problem), never answer or leak internals.
        assertProblem(result, 404, "not-found");
        return;
      }
      assertProblem(result, 401, "unauthenticated");
    });
  }

  it("an unsigned payment webhook is refused", async () => {
    const result = await client.post(
      "/api/v1/webhooks/payments/br_sec_probe",
      { event: "payment.captured" },
      { retryThrottled: true },
    );
    assert.ok([400, 401, 404].includes(result.status), `expected a refusal, got ${result.status}`);
    assertNoInternals(result);
  });

  it("setup cannot be replayed once the gym is set up, or without the setup token", async () => {
    const status = await client.get("/api/v1/setup/status");
    assert.equal(status.status, 200);
    const result = await client.post("/api/v1/setup", {
      setupToken: "x".repeat(43),
      email: "owner@forge.invalid",
      password: "x",
    });
    assert.ok(
      [401, 403, 404, 409, 422, 429].includes(result.status),
      `setup accepted an anonymous call: ${result.status}`,
    );
    assertNoInternals(result);
  });
});
