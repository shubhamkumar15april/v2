// @vitest-environment jsdom
// There is no Integrations page: devices are under Attendance, Razorpay under Payments & invoices, and messages have their own page (integration-pages.test.tsx).
import { audienceOf } from "../../support/permissions";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { apiFetch, refreshBranches, replace, state } = vi.hoisted(() => ({
  apiFetch: vi.fn(),
  refreshBranches: vi.fn(async () => {}),
  replace: vi.fn(),
  state: { role: "owner", path: "/attendance/devices" },
}));

vi.mock("@/shared/config/mode", async (original) => ({
  ...(await original<object>()),
  isDemoMode: () => false,
}));
vi.mock("next/navigation", () => ({
  usePathname: () => state.path,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace, push: vi.fn() }),
}));
vi.mock("@/shared/auth/session-context", async (importOriginal) => {
  const { withPermissions } = await import("../../support/permissions");
  const session = () => ({
    user: { role: state.role },
    authenticated: true,
    branchId: "br_1",
    branches: [],
    apiFetch,
    refreshBranches,
  });
  return withPermissions({
    ...(await importOriginal<typeof import("@/shared/auth/session-context")>()),
    useSession: session,
    useOptionalSession: session,
  });
});

import { PayNowConnection } from "@/modules/integrations";
import { ATTENDANCE_MENU, SecondaryNav } from "@/shared/navigation";

const connectors = (items: unknown[] = []) => ({
  data: { items, paymentEvents: [], reminders: [], currency: "INR" },
});

describe("connections where they are used", () => {
  beforeEach(() => {
    state.role = "owner";
    apiFetch.mockReset();
    apiFetch.mockResolvedValue(connectors());
  });
  afterEach(cleanup);

  it("Pay now setup shows the Razorpay form, and nothing to edit when it could not load", async () => {
    render(<PayNowConnection />);
    expect(await screen.findByText("Not connected")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save Razorpay" })).toBeTruthy();
    cleanup();
    apiFetch.mockRejectedValue(new Error("down"));
    render(<PayNowConnection />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Failed to load the payment connection.");
    expect(screen.queryByRole("button", { name: "Save Razorpay" })).toBeNull();
  });

  it("the Attendance menu leads back from the devices page, and hides devices from the desk", async () => {
    const menu = (role: "owner" | "reception") => (
      <SecondaryNav menu={ATTENDANCE_MENU} basePath="/attendance" audience={audienceOf(role)} />
    );
    render(menu("owner"));
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "Biometric devices" })).toHaveAttribute("aria-current", "page"),
    );
    expect(screen.getByRole("link", { name: "Check-in" })).toHaveAttribute("href", "/attendance#check-in");
    cleanup();
    state.path = "/attendance";
    render(menu("reception"));
    expect(screen.queryByRole("link", { name: "Biometric devices" })).toBeNull();
    expect(screen.getByRole("link", { name: "Door punches" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Check-in" })).toHaveAttribute("href", "#check-in");
  });
});
