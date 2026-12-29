// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const apiFetch = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/trainers",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/shared/auth/session-context", async (original) => ({
  ...(await original<object>()),
  useSession: () => ({ authenticated: true, apiFetch, user: { role: "owner", permissions: [] } }),
}));

import { CustomizationProvider } from "@/shared/customization/preferences";
import { ThemeProvider } from "@/shared/theme/theme-context";
import TrainersScreen from "@/modules/catalog/screens/trainers-screen";

window.matchMedia ??= vi.fn().mockReturnValue({
  matches: false,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
}) as unknown as typeof window.matchMedia;
afterEach(cleanup);

it("never says there are no trainers before the answer is in", async () => {
  let answer: (value: unknown) => void = () => {};
  apiFetch.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  render(
    <ThemeProvider>
      <CustomizationProvider>
        <TrainersScreen />
      </CustomizationProvider>
    </ThemeProvider>,
  );
  expect(screen.getByText("Loading trainers…")).toBeInTheDocument();
  expect(screen.queryByText("No trainers registered yet.")).toBeNull();
  answer({ data: { items: [], nextCursor: null } });
  expect(await screen.findByText("No trainers registered yet.")).toBeInTheDocument();
});
