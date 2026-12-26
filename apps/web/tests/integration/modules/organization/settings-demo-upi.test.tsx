// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/settings/branch",
  useSearchParams: () => new URLSearchParams(),
}));

import { DemoStoreProvider } from "@/demo/demo-store";
import { SettingsHub } from "@/modules/organization";
import { SessionProvider } from "@/shared/auth/session-context";
import { CustomizationProvider } from "@/shared/customization/preferences";
import { ThemeProvider } from "@/shared/theme/theme-context";

describe("Settings › Branch & policies (demo)", () => {
  const originalMode = process.env.NEXT_PUBLIC_FORGE_MODE;

  beforeAll(() => {
    if (typeof window.matchMedia !== "function") {
      Object.defineProperty(window, "matchMedia", {
        writable: true,
        value: vi.fn().mockImplementation((query: string) => ({
          matches: false,
          media: query,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          addListener: vi.fn(),
          removeListener: vi.fn(),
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

  // Demo mode has no signed-in user: the role comes from the role switcher, so the demo Owner must be able to set
  // the UPI ID, otherwise the payment QR can never be shown in the demo.
  it("lets the demo owner edit and save the invoice and UPI details", async () => {
    render(
      <SessionProvider>
        <DemoStoreProvider>
          <ThemeProvider>
            <CustomizationProvider>
              <SettingsHub initialSection="branch" />
            </CustomizationProvider>
          </ThemeProvider>
        </DemoStoreProvider>
      </SessionProvider>,
    );
    await act(async () => {
      await Promise.resolve();
    });

    const editMode = screen.getAllByRole("switch", { name: "Edit mode" })[0]!;
    fireEvent.click(editMode);
    expect((screen.getByLabelText("UPI ID (VPA)") as HTMLInputElement).disabled).toBe(false);
    expect(screen.getByRole("button", { name: "Save invoice & UPI details" })).toBeTruthy();
  });
});
