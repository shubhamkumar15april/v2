// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const replaceMock = vi.fn();
let pathname = "/settings";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: replaceMock, back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(),
}));

import { SessionProvider } from "@/shared/auth/session-context";
import { DemoStoreProvider } from "@/demo/demo-store";
import { ThemeProvider } from "@/shared/theme/theme-context";
import { CustomizationProvider } from "@/shared/customization/preferences";
import { SettingsHub } from "@/modules/organization";

async function renderHub(section?: string) {
  pathname = section ? `/settings/${section}` : "/settings";
  render(
    <ThemeProvider>
      <SessionProvider>
        <DemoStoreProvider>
          <CustomizationProvider>
            <SettingsHub initialSection={section} />
          </CustomizationProvider>
        </DemoStoreProvider>
      </SessionProvider>
    </ThemeProvider>,
  );
  await act(async () => {
    await Promise.resolve();
  });
}

describe("Settings navigation (demo, owner)", () => {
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
    replaceMock.mockReset();
    window.sessionStorage.clear();
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    if (originalMode === undefined) delete process.env.NEXT_PUBLIC_FORGE_MODE;
    else process.env.NEXT_PUBLIC_FORGE_MODE = originalMode;
  });

  it("groups the hub into this branch, all branches and personal, without Team & compliance", async () => {
    await renderHub();
    expect(screen.getAllByText("This branch").length).toBeGreaterThan(0);
    expect(screen.getAllByText("All branches").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Personal").length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: /Branches/ }).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Team & compliance/i)).not.toBeInTheDocument();
    expect(replaceMock).not.toHaveBeenCalled();
  }, 15_000);

  it("forwards the old Team & compliance address to Staff accounts", async () => {
    await renderHub("team");
    expect(replaceMock).toHaveBeenCalledWith("/accounts");
    expect(screen.getByText("Opening Staff accounts…")).toBeInTheDocument();
  }, 15_000);

  it("lets the demo Owner save the UPI ID the payment QR needs", async () => {
    await renderHub("branch");
    const upiId = screen.getByLabelText<HTMLInputElement>("UPI ID (VPA)");
    expect(upiId).toBeDisabled();
    fireEvent.click(screen.getAllByRole("switch", { name: "Edit mode" })[0]!);
    expect(upiId).toBeEnabled();
    fireEvent.change(upiId, { target: { value: "forgegym@okaxis" } });
    fireEvent.click(screen.getByRole("button", { name: "Save invoice & UPI details" }));
    expect(screen.getByRole("status")).toHaveTextContent("Invoice and UPI details saved.");
  }, 15_000);
});
