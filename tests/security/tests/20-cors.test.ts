import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SecurityClient } from "../src/http-client.ts";

/** Forge is single-origin by design: no CORS headers ever, so no other site can read API responses. */
describe("Cross-origin resource sharing", () => {
  const client = new SecurityClient();
  const evil = "https://evil.example";

  it("preflight requests from another origin get no CORS grant", async () => {
    const preflight = await client.request("OPTIONS", "/api/v1/auth/login", {
      headers: {
        Origin: evil,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type,x-csrf-token",
      },
    });
    assert.equal(preflight.headers.get("access-control-allow-origin"), null);
    assert.equal(preflight.headers.get("access-control-allow-credentials"), null);
    assert.equal(preflight.headers.get("access-control-allow-headers"), null);
  });

  for (const path of ["/api/v1/session", "/api/v1/health", "/api/v1/members"]) {
    it(`GET ${path} from another origin is not readable cross-site`, async () => {
      const result = await client.get(path, { headers: { Origin: evil } });
      assert.equal(result.headers.get("access-control-allow-origin"), null);
      assert.equal(result.headers.get("access-control-allow-credentials"), null);
    });
  }
});
