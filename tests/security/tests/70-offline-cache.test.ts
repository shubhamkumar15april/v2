import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SecurityClient } from "../src/http-client.ts";

/** The PWA must never keep API data or signed-in pages on the device (spec: offline shows no business data). */
describe("Offline cache", () => {
  const client = new SecurityClient();

  it("the service worker itself is never cached", async () => {
    const sw = await client.get("/sw.js", { headers: { Accept: "*/*" } });
    assert.equal(sw.status, 200);
    assert.match(sw.headers.get("cache-control") ?? "", /no-store/);
  });

  it("the service worker refuses to cache /api and RSC payloads", async () => {
    const source = (await client.get("/sw.js", { headers: { Accept: "*/*" } })).text;
    assert.match(source, /startsWith\(["']\/api\/["']\)\)\s*return false/, "API responses are excluded from the cache");
    assert.match(source, /_rsc/, "React Server Component payloads are excluded");
  });
});
