// @vitest-environment jsdom
import React from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

let query = "";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/members/history",
  useSearchParams: () => new URLSearchParams(query),
}));

const { apiFetch } = vi.hoisted(() => ({
  apiFetch: vi.fn(async (path: string) => ({ data: { memberships: [], events: [] }, path })),
}));
vi.mock("@/shared/auth/session-context", async (original) => ({
  ...(await original<object>()),
  useSession: () => ({ authenticated: true, apiFetch, user: { role: "owner", permissions: [] } }),
}));
vi.mock("@/shared/config/mode", async (original) => ({ ...(await original<object>()), isDemoMode: () => false }));
vi.mock("@/shared/layout/page-header", () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));

import { MemberHistoryScreen } from "@/modules/members";

afterEach(() => {
  cleanup();
  apiFetch.mockClear();
});

it("asks for nothing when the address names no member", async () => {
  query = "";
  render(<MemberHistoryScreen />);
  expect(await screen.findByText("Choose a member first.")).toBeTruthy();
  expect(apiFetch).not.toHaveBeenCalled();
});

it("asks once for the member in the address", async () => {
  query = "id=mem_1";
  render(<MemberHistoryScreen />);
  await waitFor(() => expect(screen.getByText("No memberships recorded.")).toBeTruthy());
  expect(apiFetch).toHaveBeenCalledTimes(1);
  expect(apiFetch.mock.calls[0]?.[0]).toContain("/members/mem_1/history");
  expect(screen.queryByText("Choose a member first.")).toBeNull();
});
