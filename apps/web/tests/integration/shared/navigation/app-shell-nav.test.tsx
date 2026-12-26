// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";

let pathname = "/members";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(),
}));

import { SessionProvider } from "@/shared/auth/session-context";
import { DemoStoreProvider } from "@/demo/demo-store";
import { ThemeProvider } from "@/shared/theme/theme-context";
import { CustomizationProvider } from "@/shared/customization/preferences";
import { AppShell } from "@/shared/layout/app-shell";

async function renderShell(at: string) {
  pathname = at;
  render(
    <ThemeProvider>
      <SessionProvider>
        <DemoStoreProvider>
          <CustomizationProvider>
            <AppShell>
              <p>page</p>
            </AppShell>
          </CustomizationProvider>
        </DemoStoreProvider>
      </SessionProvider>
    </ThemeProvider>,
  );
  await act(async () => {
    await Promise.resolve();
  });
}

describe("primary navigation in the app shell (demo, owner)", () => {
  const originalMode = process.env.NEXT_PUBLIC_FORGE_MODE;

  beforeAll(() => {
    if (typeof window.matchMedia !== "function") {
      Object.defineProperty(window, "matchMedia", {
        writable: true,
        value: vi.fn().mockImplementation((query: string) => ({
          matches: false,
          media: query,
          onchange: null,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          addListener: vi.fn(),
          removeListener: vi.fn(),
          dispatchEvent: vi.fn(),
        })),
      });
    }
  });

  beforeEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = "demo";
    window.sessionStorage.clear();
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    if (originalMode === undefined) delete process.env.NEXT_PUBLIC_FORGE_MODE;
    else process.env.NEXT_PUBLIC_FORGE_MODE = originalMode;
  });

  const primary = () => screen.getAllByRole("navigation", { name: "Primary navigation" })[0]!;
  const current = (nav: HTMLElement) =>
    within(nav)
      .getAllByRole("link")
      .filter((link) => link.getAttribute("aria-current") === "page");

  it.each([
    ["/members", "Members"],
    ["/members/view", "Members"],
    ["/members/inactive", "Members"],
    ["/enroll/plan", "Members"],
    ["/attendance", "Attendance"],
    ["/billing/invoices/view", "Payments & invoices"],
    ["/classes/new", "Classes"],
  ])("marks exactly one item on %s", async (at, label) => {
    await renderShell(at);
    const marked = current(primary());
    expect(marked).toHaveLength(1);
    expect(marked[0]).toHaveTextContent(label);
  });

  it("marks nothing in the sidebar on Settings, and lights the gear instead", async () => {
    await renderShell("/settings/appearance");
    expect(current(primary())).toHaveLength(0);
    expect(screen.getByRole("link", { name: "Settings" }).className).toContain("color-accent-soft");
  });

  it("no longer lists Import members in the sidebar", async () => {
    await renderShell("/overview");
    expect(within(primary()).queryByText(/Import/)).not.toBeInTheDocument();
  });

  it("exposes group toggles and the sidebar collapse button to assistive tech", async () => {
    await renderShell("/overview");
    const finance = within(primary()).getByRole("button", { name: "Finance" });
    expect(finance).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById(finance.getAttribute("aria-controls")!)).not.toBeNull();
    const collapse = screen.getByRole("button", { name: "Collapse sidebar" });
    expect(collapse).toHaveAttribute("aria-controls", "forge-primary-nav");
    fireEvent.click(collapse);
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toHaveAttribute("aria-expanded", "false");
  });

  it("shows the plain group names, with Front desk fixed open and the others foldable by their saved key", async () => {
    await renderShell("/overview");
    const nav = primary();
    expect(within(nav).getByText("Front desk").tagName).toBe("P");
    for (const label of ["Finance", "Team & floor", "Insights"]) {
      expect(within(nav).getByRole("button", { name: label })).toBeInTheDocument();
    }
    for (const key of ["Operations", "Revenue", "Training & Floor"]) {
      expect(within(nav).queryByText(key)).not.toBeInTheDocument();
    }
    // Team & floor starts folded: its saved key is still "Training & Floor".
    expect(within(nav).getByRole("button", { name: "Team & floor" })).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(within(nav).getByRole("button", { name: "Team & floor" }));
    expect(within(nav).getByRole("button", { name: "Team & floor" })).toHaveAttribute("aria-expanded", "true");
  });

  it("opens Enroll & pay from the header", async () => {
    await renderShell("/overview");
    const add = screen.getAllByRole("link", { name: "Enroll and pay" })[0]!;
    expect(add).toHaveAttribute("href", "/members/new");
    expect(screen.queryByRole("link", { name: "Add member" })).not.toBeInTheDocument();
  });

  it("shows the tagline under the name, the default one too", async () => {
    await renderShell("/overview");
    expect(screen.getAllByText("BUSINESS, IN MOTION").length).toBeGreaterThan(0);
  });

  it("builds the mobile bar from the config", async () => {
    await renderShell("/attendance");
    const bar = screen.getByRole("navigation", { name: "Mobile shortcuts" });
    expect(within(bar).getByRole("link", { name: "Check-in" })).toHaveAttribute("aria-current", "page");
    expect(
      within(bar)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toEqual(["/overview", "/members", "/attendance", "/classes"]);
  });
});
