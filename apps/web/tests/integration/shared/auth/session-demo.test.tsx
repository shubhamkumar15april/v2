// @vitest-environment jsdom
// The demo has no server: nothing in it may send a request, whatever a screen asks for.
import React from "react";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SessionProvider, useSession } from "@/shared/auth/session-context";

const fetchMock = vi.fn();
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_FORGE_MODE", "demo");
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("sends nothing from the demo, at the start or when a screen reads or saves", async () => {
  const { result } = renderHook(() => useSession(), {
    wrapper: ({ children }: { children: React.ReactNode }) => <SessionProvider>{children}</SessionProvider>,
  });
  await act(async () => {
    await expect(result.current.apiFetch("/api/v1/members")).rejects.toThrow("The demo has no server.");
    await expect(result.current.apiFetch("/api/v1/leads", { method: "POST", body: {} })).rejects.toThrow("no server");
    await result.current.refreshSession();
    await result.current.logout();
  });
  expect(fetchMock).not.toHaveBeenCalled();
});
