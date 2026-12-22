// @vitest-environment jsdom
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/workouts",
  useSearchParams: () => new URLSearchParams(),
}));

import { SessionProvider } from "@/shared/auth/session-context";
import { DemoStoreProvider } from "@/demo/demo-store";
import { ThemeProvider } from "@/shared/theme/theme-context";
import { CustomizationProvider } from "@/shared/customization/preferences";
import { AssessmentsScreen, WorkoutsScreen } from "@/modules/portal";

const NOTICE = /non-medical.*do not constitute professional medical advice/i;

function renderScreen(Screen: React.ComponentType) {
  return render(
    <ThemeProvider>
      <SessionProvider>
        <DemoStoreProvider>
          <CustomizationProvider>
            <Screen />
          </CustomizationProvider>
        </DemoStoreProvider>
      </SessionProvider>
    </ThemeProvider>,
  );
}

// AC-098 / FR-ASM-03: every workout and assessment page shows the non-medical notice, demo mode included.
describe("Health pages non-medical notice", () => {
  const originalMode = process.env.NEXT_PUBLIC_FORGE_MODE;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = "demo";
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

  afterEach(() => {
    cleanup();
    process.env.NEXT_PUBLIC_FORGE_MODE = originalMode;
  });

  it.each([
    ["workout plans", WorkoutsScreen],
    ["assessments", AssessmentsScreen],
  ])("shows the notice on %s", async (_name, Screen) => {
    renderScreen(Screen);
    expect(await screen.findByText(NOTICE)).toHaveAttribute("role", "note");
  });
});
