// @vitest-environment jsdom
// Setting the UPI ID from a payment screen decides who receives the money, so the server asks for the Owner's password.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { apiFetch, refreshBranches } = vi.hoisted(() => ({
  apiFetch: vi.fn(),
  refreshBranches: vi.fn(async () => {}),
}));

vi.mock("@/shared/config/mode", async (original) => ({
  ...(await original<object>()),
  isDemoMode: () => false,
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/billing",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/shared/auth/session-context", async (importOriginal) => {
  const { withPermissions } = await import("../../../support/permissions");
  const session = () => ({
    user: { role: "owner" },
    authenticated: true,
    branchId: "br_1",
    branches: [{ id: "br_1", isCurrent: true, upiVpa: null }],
    branchesStatus: "ready",
    apiFetch,
    refreshBranches,
  });
  return withPermissions({
    ...(await importOriginal<typeof import("@/shared/auth/session-context")>()),
    useSession: session,
    useOptionalSession: session,
  });
});

import { DemoStoreProvider } from "@/demo/demo-store";
import { UpiPaymentQr } from "@/modules/billing";

describe("UPI ID typed on a payment screen (server mode)", () => {
  beforeEach(() => {
    apiFetch.mockReset();
    apiFetch.mockResolvedValue({ data: { branch: { version: 4 } } });
    refreshBranches.mockClear();
  });
  afterEach(cleanup);

  it("asks for the owner's password before saving, and sends it with the UPI ID", async () => {
    render(
      <DemoStoreProvider>
        <UpiPaymentQr amountMinor={50000} currency="INR" note="INV-1" />
      </DemoStoreProvider>,
    );
    expect(screen.queryByLabelText("Your current password")).toBeNull();
    fireEvent.change(screen.getByLabelText(/UPI ID once/), { target: { value: "forgegym@okaxis" } });
    fireEvent.click(screen.getByRole("button", { name: "Save UPI ID" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter your current password");
    expect(apiFetch).not.toHaveBeenCalled();

    const password = screen.getByLabelText("Your current password");
    fireEvent.change(password, { target: { value: "example-pass" } });
    fireEvent.keyDown(password, { key: "Enter" });
    await waitFor(() => expect(refreshBranches).toHaveBeenCalledTimes(1));
    expect(apiFetch).toHaveBeenLastCalledWith("/api/v1/settings", {
      method: "PATCH",
      ifMatch: 4,
      body: { upiVpa: "forgegym@okaxis", currentPassword: "example-pass" },
    });
    expect(password).toHaveValue("");
  });
});
