// The live app and the demo are chosen once, when built. A wrong or missing setting must never give the other app.
import path from "node:path";
import { describe, expect, it } from "vitest";
import { appTarget, foreignFiles, liveSettings, requireDemoCopy } from "../../../app-target";
import { cloudflareHeadersFile, demoHeaders } from "../../../security-headers";
import loader from "../../../scripts/app-target-loader.cjs";

const web = path.resolve(import.meta.dirname, "../../..");

describe("appTarget", () => {
  it("is the live app unless the demo is asked for", () => {
    expect(appTarget({})).toBe("live");
    expect(appTarget({ FORGE_APP: "live", NEXT_PUBLIC_FORGE_MODE: "server" })).toBe("live");
    expect(appTarget({ FORGE_APP: "demo" })).toBe("demo");
    expect(appTarget({ FORGE_APP: "demo", NEXT_PUBLIC_FORGE_MODE: "demo" })).toBe("demo");
  });

  it("stops instead of guessing when a setting is wrong", () => {
    for (const wrong of ["Demo", "server", "dmeo", " "])
      expect(() => appTarget({ FORGE_APP: wrong })).toThrow("FORGE_APP");
    for (const wrong of ["demo", "Demo", "live", "sever"]) {
      expect(() => appTarget({ NEXT_PUBLIC_FORGE_MODE: wrong })).toThrow("this is the live app");
    }
    expect(() => appTarget({ FORGE_APP: "demo", NEXT_PUBLIC_FORGE_MODE: "server" })).toThrow("this is the demo");
  });

  it("refuses the demo while a setting of the live app is present, and names it without its value", () => {
    for (const name of [
      "SUPABASE_URL",
      "SUPABASE_SECRET_KEY",
      "FORGE_DATABASE_URL",
      "FORGE_MIGRATION_DATABASE_URL",
      "FORGE_APP_SECRET",
      "FORGE_MFA_KEYS",
    ]) {
      expect(liveSettings({ [name]: "private-value" })).toEqual([name]);
      expect(() => appTarget({ FORGE_APP: "demo", [name]: "private-value" })).toThrow(name);
      expect(() => appTarget({ FORGE_APP: "demo", [name]: "private-value" })).not.toThrow("private-value");
      expect(appTarget({ [name]: "private-value" })).toBe("live");
    }
    expect(
      appTarget({
        FORGE_APP: "demo",
        SUPABASE_URL: "",
        FORGE_DEMO_PORT: "3100",
      }),
    ).toBe("demo");
  });

  it("builds the demo only from a copy without the server", () => {
    expect(() => requireDemoCopy(web)).toThrow("npm run demo:build");
    expect(() => requireDemoCopy(path.join(web, "public"))).not.toThrow();
  });
});

describe("foreignFiles", () => {
  it("finds demo files in the live app and server files in the demo", () => {
    const files = [
      "D:\\forge\\apps\\web\\src\\demo\\demo-fixtures.ts",
      "/forge/apps/web/src/modules/members/screens/members/demo-view.tsx",
      "/forge/apps/web/src/server/platform/postgres.ts",
      "/forge/apps/web/src/app/api/health/route.ts",
      "/forge/apps/web/node_modules/pg/lib/index.js",
      "/forge/apps/web/src/modules/members/index.ts",
    ];
    expect(foreignFiles("live", files)).toEqual([
      "src/demo/demo-fixtures.ts",
      "src/modules/members/screens/members/demo-view.tsx",
    ]);
    expect(foreignFiles("demo", files)).toEqual([
      "node_modules/pg/lib/index.js",
      "src/app/api/health/route.ts",
      "src/server/platform/postgres.ts",
    ]);
  });
});

describe("app-target-loader", () => {
  const load = (demo: boolean, code: string) => loader.call({ getOptions: () => ({ demo }) }, code);

  it("writes the answer into every call and leaves the function itself alone", () => {
    expect(load(false, "return isDemoMode() ? <Demo /> : <Live />;")).toBe("return false ? <Demo /> : <Live />;");
    expect(load(true, "if (isDemoMode() || x) return;")).toBe("if (true || x) return;");
    expect(load(true, "export function isDemoMode(): boolean {")).toBe("export function isDemoMode(): boolean {");
  });
});

describe("demoHeaders", () => {
  it("lets the demo load nothing from another site", () => {
    const headers = demoHeaders(cloudflareHeadersFile());
    expect(headers).not.toContain("https://");
    expect(headers).toContain("connect-src 'self';");
    expect(headers).toContain("frame-src 'none';");
  });
});
