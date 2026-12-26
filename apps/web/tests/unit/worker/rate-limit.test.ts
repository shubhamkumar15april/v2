import { afterEach, describe, expect, it, vi } from "vitest";
import { createEdgeWorker, EDGE_HEADER } from "../../../worker/edge-proxy";
import { edgeRateLimit, type RateLimiter } from "../../../worker/rate-limit";

const limiter = (success = true) => {
  const limit = vi.fn<RateLimiter["limit"]>(async () => ({ success }));
  return { limit };
};
const call = (path: string, method = "GET", headers: Record<string, string> = { "CF-Connecting-IP": "203.0.113.7" }) =>
  new Request(`https://forge.example${path}`, { method, headers });

describe("edge rate limits", () => {
  afterEach(() => vi.restoreAllMocks());

  it("counts every API call by client address", async () => {
    const api = limiter();
    const auth = limiter();
    const env = { FORGE_API_LIMITER: api, FORGE_AUTH_LIMITER: auth };
    expect(await edgeRateLimit(call("/api/v1/members"), env)).toBeNull();
    expect(api.limit).toHaveBeenCalledWith({ key: "203.0.113.7" });
    expect(auth.limit).not.toHaveBeenCalled();
  });

  it.each(["/api/v1/auth/login", "/api/v1/auth/mfa/challenge", "/api/v1/setup", "/API/v1/auth/login/"])(
    "also counts %s against the tighter sign-in limit",
    async (path) => {
      const api = limiter();
      const response = await edgeRateLimit(call(path, "POST"), {
        FORGE_API_LIMITER: api,
        FORGE_AUTH_LIMITER: limiter(false),
      });
      expect(response?.status).toBe(429);
      expect(response?.headers.get("Retry-After")).toBe("60");
      expect(await response?.json()).toMatchObject({
        status: 429,
        type: expect.stringContaining("rate-limit-exceeded"),
      });
      expect(api.limit).not.toHaveBeenCalled();
    },
  );

  it("never blocks when a limiter is missing, fails, or the address is unknown", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const broken = { limit: vi.fn(async () => Promise.reject(new Error("down"))) };
    expect(await edgeRateLimit(call("/api/v1/members"), {})).toBeNull();
    expect(await edgeRateLimit(call("/api/v1/members"), { FORGE_API_LIMITER: broken })).toBeNull();
    expect(await edgeRateLimit(call("/api/v1/members", "GET", {}), { FORGE_API_LIMITER: limiter(false) })).toBeNull();
  });

  it("stops a flood before the app or the API host, but never pages", async () => {
    const next = { fetch: vi.fn(async () => new Response("next")) };
    const upstream = vi.fn(async () => new Response("{}"));
    const worker = createEdgeWorker(next, upstream as unknown as typeof fetch);
    const flooded = { FORGE_API_LIMITER: limiter(false) };
    const proxied = { ...flooded, FORGE_API_ORIGIN: "https://api.forge.example", FORGE_EDGE_SECRET: "s".repeat(40) };
    const signedIn = { "CF-Connecting-IP": "203.0.113.7", Cookie: `forge_session=${"a".repeat(43)}` };
    for (const env of [flooded, proxied]) {
      expect((await worker.fetch(call("/api/v1/members", "GET", signedIn), env, {})).status).toBe(429);
    }
    expect(next.fetch).not.toHaveBeenCalled();
    expect(upstream).not.toHaveBeenCalled();
    expect(await (await worker.fetch(call("/members"), flooded, {})).text()).toBe("next");

    // An unported operation coming back from the API was already counted on its way out.
    const returning = call("/api/v1/members", "GET", { ...signedIn, [EDGE_HEADER]: "s".repeat(40) });
    expect(await (await worker.fetch(returning, proxied, {})).text()).toBe("next");
  });
});
