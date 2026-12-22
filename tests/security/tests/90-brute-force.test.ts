import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assertProblem } from "../src/assertions.ts";
import { config } from "../src/config.ts";
import { SecurityClient } from "../src/http-client.ts";

/**
 * Credential stuffing / brute force (ASVS V2.2.1): repeated failed sign-ins from one address are throttled with 429
 * and Retry-After. Runs last because it locks this machine's address out of sign-in for about a minute.
 */
describe("Brute-force protection", { skip: !config.bruteForce && "FORGE_SECURITY_BRUTE_FORCE=false" }, () => {
  it("throttles repeated failed sign-ins", async () => {
    const client = new SecurityClient();
    await client.prime();
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 15; attempt++) {
      const result = await client.post("/api/v1/auth/login", {
        email: `brute-${attempt}@forge.invalid`,
        password: "Wrong-password-1",
      });
      statuses.push(result.status);
      if (result.status === 429) {
        assertProblem(result, 429, "rate-limit-exceeded");
        assert.ok(Number(result.headers.get("retry-after")) > 0, "429 says when to retry");
        return;
      }
      assertProblem(result, 401, "invalid-credentials");
    }
    assert.fail(`15 failed sign-ins were never throttled: ${statuses.join(",")}`);
  });
});
