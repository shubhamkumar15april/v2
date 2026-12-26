import { describe, expect, it, vi } from "vitest";
import { createEdgeWorker } from "../../../worker/edge-proxy";
import { legacyDetailLocation, staticSite, type StaticEnv } from "../../../worker/static-site";
import { cloudflareHeadersFile, securityHeaderRules } from "../../../security-headers";

const assets = () => ({ fetch: vi.fn(async () => new Response("asset")) });

describe("static site (FORGE_RENDER_MODE=static)", () => {
  it("redirects path-style detail links to the ?id= pages and leaves other routes alone", () => {
    const at = (path: string) => legacyDetailLocation(new URL(`https://forge.example${path}`));
    expect(at("/members/mem_1")).toBe("/members/view?id=mem_1");
    expect(at("/members/mem_1/history")).toBe("/members/history?id=mem_1");
    expect(at("/members/mem_1?enrolled=1")).toBe("/members/view?enrolled=1&id=mem_1");
    expect(at("/billing/invoices/inv_9")).toBe("/billing/invoices/view?id=inv_9");
    expect(at("/classes/cls_2")).toBe("/classes/view?id=cls_2");
    for (const path of [
      "/members/new",
      "/members/import",
      "/members/inactive",
      "/leads/new",
      "/members/view",
      "/classes/cls_2/history",
      "/members",
      "/settings/team",
    ]) {
      expect(at(path), path).toBeNull();
    }
  });

  it("serves pages from assets, redirects legacy links and never answers /api/* from assets", async () => {
    const env: StaticEnv = { ASSETS: assets() };
    const page = await staticSite.fetch(new Request("https://forge.example/members/view?id=mem_1"), env, {});
    expect(await page.text()).toBe("asset");
    const legacy = await staticSite.fetch(new Request("https://forge.example/members/mem_1"), env, {});
    expect(legacy.status).toBe(308);
    expect(legacy.headers.get("Location")).toBe("/members/view?id=mem_1");
    expect(legacy.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
    expect(legacy.headers.get("Strict-Transport-Security")).toContain("max-age=");
    const api = await staticSite.fetch(new Request("https://forge.example/api/v1/members"), env, {});
    expect(api.status).toBe(503);
    expect(api.headers.get("X-Frame-Options")).toBe("DENY");
    expect(api.headers.get("Cache-Control")).toContain("no-store");
    expect(env.ASSETS.fetch).toHaveBeenCalledTimes(1);
  });

  it("sends /api/* to the Forge API when the edge proxy is configured", async () => {
    const upstream = vi.fn(async () => new Response("{}", { status: 200 }));
    const env: StaticEnv = {
      ASSETS: assets(),
      FORGE_API_ORIGIN: "https://api.forge.example",
      FORGE_EDGE_SECRET: "s".repeat(40),
    };
    const worker = createEdgeWorker(staticSite, upstream as unknown as typeof fetch);
    const response = await worker.fetch(
      new Request("https://forge.example/api/v1/session", { headers: { Cookie: `forge_session=${"a".repeat(43)}` } }),
      env,
      {},
    );
    expect(response.status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(1);
    expect(env.ASSETS.fetch).not.toHaveBeenCalled();
  });
});

describe("security headers single source", () => {
  it("emits the same production CSP for SSR (next.config) and static (_headers)", () => {
    const csp = securityHeaderRules(false)[0]!.headers.find((h) => h.key === "Content-Security-Policy")!.value;
    expect(cloudflareHeadersFile()).toContain(`Content-Security-Policy: ${csp}`);
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).toContain("connect-src 'self' https://video.bunnycdn.com;");
    expect(csp).toContain("frame-src https://iframe.mediadelivery.net;");
  });
});
