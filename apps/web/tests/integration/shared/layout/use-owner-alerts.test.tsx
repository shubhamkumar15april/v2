// @vitest-environment jsdom
// The owner's alerts are read for somebody who is looking: never from a hidden tab, and never again within five
// minutes unless the bell asks.
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { apiFetch, session } = vi.hoisted(() => {
  const apiFetch = vi.fn(async () => ({ data: { currency: "INR" }, etag: null }));
  return { apiFetch, session: { authenticated: true, user: { role: "owner" }, branchId: "br_1", apiFetch } };
});
vi.mock("@/shared/auth/session-context", async () => {
  const { withPermissions } = await import("../../../support/permissions");
  return withPermissions({ useSession: () => session });
});
vi.mock("@/shared/config/mode", async (original) => ({
  ...(await original<object>()),
  isDemoMode: () => false,
}));
vi.mock("@/shared/customization/preferences", () => ({
  useCustomization: () => ({ prefs: { alerts: {} } }),
}));
vi.mock("@/shared/api/alerts", async (original) => ({
  ...(await original<typeof import("@/shared/api/alerts")>()),
  alertLines: () => [],
}));

import { DemoStoreProvider } from "@/demo/demo-store";
import { OWNER_ALERTS_REFRESH_MS, useOwnerAlerts } from "@/shared/layout/use-owner-alerts";

let visibility: DocumentVisibilityState = "visible";
const show = (state: DocumentVisibilityState) =>
  act(async () => {
    visibility = state;
    document.dispatchEvent(new Event("visibilitychange"));
  });
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.useFakeTimers();
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  apiFetch.mockClear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("reads once, then every five minutes while the page is visible", async () => {
  renderHook(() => useOwnerAlerts(), { wrapper: DemoStoreProvider });
  await wait(OWNER_ALERTS_REFRESH_MS - 1000);
  expect(apiFetch).toHaveBeenCalledTimes(1);
  await wait(2000);
  expect(apiFetch).toHaveBeenCalledTimes(2);
  await wait(OWNER_ALERTS_REFRESH_MS);
  expect(apiFetch).toHaveBeenCalledTimes(3);
});

it("asks nothing while hidden and catches up once when shown again", async () => {
  renderHook(() => useOwnerAlerts(), { wrapper: DemoStoreProvider });
  await wait(1000);
  await show("hidden");
  await wait(OWNER_ALERTS_REFRESH_MS * 12);
  expect(apiFetch).toHaveBeenCalledTimes(1);
  await show("visible");
  await wait(0);
  expect(apiFetch).toHaveBeenCalledTimes(2);
});

it("does not ask again when the user comes back within five minutes, unless the bell is opened", async () => {
  const { result } = renderHook(() => useOwnerAlerts(), { wrapper: DemoStoreProvider });
  await wait(60_000);
  await show("hidden");
  await show("visible");
  act(() => void window.dispatchEvent(new Event("focus")));
  await wait(0);
  expect(apiFetch).toHaveBeenCalledTimes(1);
  act(() => result.current.refresh());
  await wait(0);
  expect(apiFetch).toHaveBeenCalledTimes(2);
});

it("says the alerts could not be read instead of saying there are none", async () => {
  apiFetch.mockRejectedValueOnce(new Error("offline"));
  const { result } = renderHook(() => useOwnerAlerts(), { wrapper: DemoStoreProvider });
  expect(result.current.status).toBe("loading");
  await wait(0);
  expect(result.current).toMatchObject({ status: "error", alerts: null });
  act(() => result.current.refresh());
  await wait(0);
  expect(result.current.status).toBe("ready");
  // A later failure keeps the last answer.
  apiFetch.mockRejectedValueOnce(new Error("offline"));
  act(() => result.current.refresh());
  await wait(0);
  expect(result.current).toMatchObject({ status: "error", alerts: { currency: "INR" } });
});
