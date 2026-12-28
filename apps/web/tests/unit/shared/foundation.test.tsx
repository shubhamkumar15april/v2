// @vitest-environment jsdom
import React from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi, afterEach } from "vitest";
import { isDemoMode, storageName } from "@/shared/config/mode";
import { createForgeApiClient } from "@/shared/api/client";
import { isCacheableStaticPath } from "@/shared/pwa/sw-rules";
import { StatusBadge } from "@/shared/ui/status-badge";
import {
  DEFAULT_GLASS_TRANSPARENCY,
  THEME_COLOR_DEFINITIONS,
  accentColors,
  colorContrast,
  createDefaultThemeAppearance,
  defaultThemeColor,
  normalizeThemeAppearance,
  normalizeThemeColor,
  themeColorProperty,
} from "@/shared/theme/appearance";
import { ROLE_PRESETS, createDefaultPreferences, normalizePreferences } from "@/shared/customization/preferences";

describe("M0 Foundation Frontend Guards", () => {
  const originalEnv = process.env.NEXT_PUBLIC_FORGE_MODE;

  afterEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = originalEnv;
    vi.restoreAllMocks();
  });

  it("defaults operating mode safely to server unless explicitly demo", () => {
    delete process.env.NEXT_PUBLIC_FORGE_MODE;
    expect(isDemoMode()).toBe(false);
    expect(storageName("theme")).toBe("forge-theme");

    process.env.NEXT_PUBLIC_FORGE_MODE = "demo";
    expect(isDemoMode()).toBe(true);
    expect(storageName("theme")).toBe("forge-demo-theme");
  });

  it("never caches /api/*, _rsc queries, or RSC component requests in service worker", () => {
    const origin = "https://forge.example.com";
    expect(isCacheableStaticPath("https://forge.example.com/offline", "GET", origin)).toBe(true);
    expect(isCacheableStaticPath("https://forge.example.com/_next/static/chunks/app.js", "GET", origin)).toBe(true);

    expect(isCacheableStaticPath("https://forge.example.com/api/v1/members", "GET", origin)).toBe(false);
    expect(isCacheableStaticPath("https://forge.example.com/members?_rsc=123", "GET", origin)).toBe(false);
    expect(isCacheableStaticPath("https://forge.example.com/members", "GET", origin, "text/x-component")).toBe(false);
    expect(isCacheableStaticPath("https://forge.example.com/offline", "POST", origin)).toBe(false);
  });

  it("attaches X-CSRF-TOKEN on state-changing requests and omits it on GET", async () => {
    const capturedRequests: Request[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (input instanceof Request) {
        capturedRequests.push(input);
      }
      return new Response(
        JSON.stringify({ authenticated: false, user: null, csrfToken: "csrf_test_token_123", expiresAt: null }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = createForgeApiClient(() => "csrf_test_token_123", "https://forge.example.com");
    await client.GET("/api/v1/session");
    expect(capturedRequests[0]?.headers.get("X-CSRF-TOKEN")).toBeNull();

    await client.POST("/api/v1/session" as never);
    expect(capturedRequests[1]?.headers.get("X-CSRF-TOKEN")).toBe("csrf_test_token_123");
  });

  it("renders StatusBadge with accessible text label alongside icon", () => {
    render(<StatusBadge tone="active" label="Active" />);
    expect(screen.getByText("Active")).toBeInTheDocument();
  });

  it("normalizes preferences safely across all 18 views, hidden KPIs, and role presets", () => {
    const base = createDefaultPreferences();
    expect(Object.keys(base.views)).toHaveLength(18);
    expect(base.dashboard.hiddenKpis).toEqual([]);

    const normalized = normalizePreferences({
      accentPreset: "emerald",
      dashboard: { hiddenKpis: ["revenue", "invalid_kpi"], hiddenSections: ["kpis", "bogus"] },
      views: { inventory: { density: "compact", pageSize: 20, hiddenColumns: ["unitCost"], defaultFilter: "low" } },
    });
    expect(normalized.accentPreset).toBe("emerald");
    expect(normalized.dashboard.hiddenKpis).toEqual(["revenue"]);
    expect(normalized.dashboard.hiddenSections).toEqual(["kpis"]);
    expect(normalized.views.inventory).toEqual({
      hiddenColumns: ["unitCost"],
      density: "compact",
      pageSize: 20,
      defaultFilter: "low",
    });

    const floor = ROLE_PRESETS.trainer_floor.apply({ ...base, accentPreset: "sky", brandTagline: "IRON STUDIO" });
    expect(floor.accentPreset).toBe("sky");
    expect(floor.brandTagline).toBe("IRON STUDIO");
    expect(floor.dashboard.hiddenKpis).toEqual(["revenue", "outstanding"]);
    expect(floor.nav.hiddenHrefs).toContain("/billing");
  });

  it("normalizes theme appearance safely and keeps globals.css token defaults synced", () => {
    expect(normalizeThemeColor("#5b4fd6")).toBe("#5B4FD6");
    expect(normalizeThemeColor("red")).toBeUndefined();

    const parsed = normalizeThemeAppearance(
      { light: { colors: { accent: "#123456", invalid: "#000000" }, transparency: 140 } },
      createDefaultThemeAppearance(),
    );
    expect(parsed.light.colors).toEqual({ accent: "#123456" });
    expect(parsed.light.transparency).toBe(100);

    const derived = accentColors({ accent: "#D9CFFF" });
    expect(derived["accent-ink"]).toBe("#000000");

    expect(
      colorContrast(defaultThemeColor("text-primary", "light"), defaultThemeColor("bg-surface", "light")),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      colorContrast(defaultThemeColor("text-primary", "dark"), defaultThemeColor("bg-surface", "dark")),
    ).toBeGreaterThanOrEqual(4.5);

    // Hex colours are case-insensitive in CSS (the formatter writes them lowercase).
    const globalsCss = readFileSync(resolve(process.cwd(), "src/styles/globals.css"), "utf8").toLowerCase();
    expect(globalsCss).toContain(`--glass-transparency: ${DEFAULT_GLASS_TRANSPARENCY}%;`);
    for (const key of Object.keys(THEME_COLOR_DEFINITIONS) as (keyof typeof THEME_COLOR_DEFINITIONS)[]) {
      expect(globalsCss).toContain(`${themeColorProperty(key)}: ${defaultThemeColor(key, "light")};`.toLowerCase());
      expect(globalsCss).toContain(`${themeColorProperty(key)}: ${defaultThemeColor(key, "dark")};`.toLowerCase());
    }
  });
});
