// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";

let pathname = "/attendance";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(),
}));

import { SessionProvider } from "@/shared/auth/session-context";
import { DemoStoreProvider } from "@/demo/demo-store";
import { PageHeader } from "@/shared/layout/page-header";

async function renderHeader(at: string, props: { relatedTo?: string } = {}, providers = true) {
  pathname = at;
  const header = <PageHeader title="Page" {...props} />;
  render(
    providers ? (
      <SessionProvider>
        <DemoStoreProvider>{header}</DemoStoreProvider>
      </SessionProvider>
    ) : (
      header
    ),
  );
  await act(async () => {
    await Promise.resolve();
  });
}

describe("Related links under the page title (demo, owner)", () => {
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
  });

  afterEach(() => {
    cleanup();
    if (originalMode === undefined) delete process.env.NEXT_PUBLIC_FORGE_MODE;
    else process.env.NEXT_PUBLIC_FORGE_MODE = originalMode;
  });

  it("titles a tab after its menu entry, and the browser tab after the page", async () => {
    await renderHeader("/plans");
    expect(screen.getByRole("heading", { level: 1 })).toHaveAccessibleName("Members: Page");
    expect(document.title).toBe("Page | Forge");
    // Next replaces the title element once the page has loaded; the name stays.
    document.querySelector("title")?.remove();
    document.head.append(Object.assign(document.createElement("title"), { textContent: "Forge" }));
    await vi.waitFor(() => expect(document.title).toBe("Page | Forge"));
    cleanup();
    // A record keeps its own title, and its name stays out of the browser's history.
    await renderHeader("/members/view");
    expect(screen.getByRole("heading", { level: 1 })).toHaveAccessibleName("Page");
    expect(document.title).toBe("Members | Forge");
  });

  it("links Attendance to the other door-access pages", async () => {
    await renderHeader("/attendance");
    const related = screen.getByRole("navigation", { name: "Related pages" });
    // The door pages need the server, so the demo leaves them out (nav-model.test.ts covers the signed-in roles).
    expect(within(related).queryByRole("link", { name: "Biometric devices" })).toBeNull();
    expect(within(related).queryByRole("link", { name: "Integrations" })).toBeNull();
    expect(within(related).getByRole("link", { name: "Issues" })).toHaveAttribute("href", "/members?tab=issues");
  });

  it("uses the tab a Members page passes", async () => {
    await renderHeader("/members", { relatedTo: "/members?tab=issues" });
    const related = screen.getByRole("navigation", { name: "Related pages" });
    expect(within(related).getByRole("link", { name: "Attendance" })).toHaveAttribute("href", "/attendance");
  });

  it("shows nothing on pages outside a workflow, or without a signed-in role", async () => {
    await renderHeader("/overview");
    expect(screen.queryByRole("navigation", { name: "Related pages" })).not.toBeInTheDocument();
    cleanup();
    await renderHeader("/attendance", {}, false);
    expect(screen.queryByRole("navigation", { name: "Related pages" })).not.toBeInTheDocument();
  });
});
