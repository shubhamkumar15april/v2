import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isHttps } from "../src/config.ts";
import { SecurityClient } from "../src/http-client.ts";

/** OWASP ASVS V14.4 (HTTP security headers) on the HTML shell and the API. */
describe("Security headers", () => {
  const client = new SecurityClient();

  it("HTML pages send the browser hardening headers", async () => {
    const page = await client.get("/login", { headers: { Accept: "text/html" } });
    assert.equal(page.status, 200);
    const h = page.headers;
    assert.equal(h.get("x-content-type-options"), "nosniff");
    assert.equal(h.get("x-frame-options"), "DENY");
    assert.equal(h.get("referrer-policy"), "strict-origin-when-cross-origin");
    assert.match(h.get("permissions-policy") ?? "", /camera=\(\).*microphone=\(\).*geolocation=\(\)/);
    assert.match(h.get("strict-transport-security") ?? "", /max-age=(\d{8,}|3153600\d)/, "HSTS for at least a year");
    assert.equal(h.get("cross-origin-opener-policy"), "same-origin");
    assert.equal(h.get("cross-origin-resource-policy"), "same-origin");
    assert.equal(h.get("x-permitted-cross-domain-policies"), "none");
    assert.equal(h.get("x-powered-by"), null, "no framework banner");
  });

  it("the content security policy blocks framing, plugins, foreign scripts and eval", async () => {
    const csp = (await client.get("/login")).headers.get("content-security-policy") ?? "";
    for (const directive of [
      "default-src 'self'",
      "frame-ancestors 'none'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ]) {
      assert.ok(csp.includes(directive), `CSP lacks ${directive}: ${csp}`);
    }
    const scripts = /script-src ([^;]*)/.exec(csp)?.[1] ?? "";
    assert.doesNotMatch(scripts, /'unsafe-eval'|\*|https?:|data:/, `script-src allows too much: ${scripts}`);
    assert.match(
      csp,
      /connect-src 'self' https:\/\/video\.bunnycdn\.com(;|$)/,
      "the app talks to its own origin and Bunny Stream uploads only",
    );
  });

  it("authenticated HTML is never stored by caches", async () => {
    const page = await client.get("/members");
    assert.match(page.headers.get("cache-control") ?? "", /no-store/);
  });

  it("API responses are uncacheable and typed", async () => {
    for (const path of ["/api/v1/health", "/api/v1/session", "/api/v1/does-not-exist"]) {
      const result = await client.get(path);
      assert.match(result.headers.get("cache-control") ?? "", /no-store/, `${path} is cacheable`);
      assert.equal(result.headers.get("x-content-type-options"), "nosniff", `${path} lacks nosniff`);
      assert.match(result.headers.get("content-type") ?? "", /json/, `${path} is not JSON`);
    }
  });

  it("HSTS is meaningful only over HTTPS", { skip: !isHttps && "base URL is http" }, async () => {
    const health = await client.get("/api/v1/health");
    assert.ok(health.headers.get("strict-transport-security"));
  });
});
