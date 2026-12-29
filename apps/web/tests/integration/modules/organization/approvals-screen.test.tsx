// @vitest-environment jsdom
// Approvals: what waits for a second person, what each person can do about it, and what comes back.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Approval } from "@/shared/api/approvals";
import type { ApiFetchOptions } from "@/shared/auth/session-context";

const { apiFetch } = vi.hoisted(() => ({ apiFetch: vi.fn() }));

vi.mock("@/shared/config/mode", async (original) => ({ ...(await original<object>()), isDemoMode: () => false }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/approvals",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/shared/auth/session-context", async (importOriginal) => {
  const { withPermissions } = await import("../../../support/permissions");
  const session = {
    user: { id: "us_head", role: "owner" },
    authenticated: true,
    branchId: "br_1",
    branches: [],
    branchTimeZone: "Asia/Kolkata",
    apiFetch,
  };
  return withPermissions({
    ...(await importOriginal<typeof import("@/shared/auth/session-context")>()),
    useSession: () => session,
  });
});

import { DemoStoreProvider } from "@/demo/demo-store";
import { ApprovalsScreen } from "@/modules/organization";

const approval = (id: string, kind: Approval["kind"], more: Partial<Approval> = {}): Approval => ({
  id,
  kind,
  status: "waiting",
  about: "Renewal, Monthly",
  personName: "Asha Rao",
  reason: "Loyal",
  amountMinor: 100_000,
  currency: "INR",
  branchName: "Main",
  memberId: null,
  invoiceId: null,
  paymentId: null,
  createdAt: "2026-12-29T05:00:00.000Z",
  requestedByName: "Pooja",
  requestedByMe: false,
  decidedAt: null,
  decidedByName: null,
  canApprove: true,
  ...more,
});
let items: Approval[];
const writes = () =>
  apiFetch.mock.calls.filter(([, options]) => (options as ApiFetchOptions | undefined)?.method !== undefined);
const open = () =>
  render(
    <DemoStoreProvider>
      <ApprovalsScreen />
    </DemoStoreProvider>,
  );
const approve = async () => {
  fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
  fireEvent.change(await screen.findByLabelText("Your current password"), { target: { value: "example-pass" } });
  fireEvent.click(screen.getAllByRole("button", { name: "Approve" }).at(-1)!);
};

describe("approvals", () => {
  beforeEach(() => {
    items = [];
    apiFetch.mockReset().mockImplementation(async (path: string, options?: ApiFetchOptions) => {
      if (!options?.method) return { data: { items: path.includes("status=waiting") ? items : [], nextCursor: null } };
      if (path.startsWith("/api/v1/refund-requests/")) return { data: { status: "processed", failureReason: null } };
      const invitation =
        items[0]?.kind === "owner"
          ? { invitation: { displayName: "Nisha", email: "nisha@example.com" }, token: "secret-token", emailed: false }
          : null;
      return { data: { approval: items[0], invitation } };
    });
  });
  afterEach(cleanup);

  it("says that nothing waits", async () => {
    open();
    expect(await screen.findByText("Nothing waits for approval")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Decided" }));
    expect(await screen.findByText("Nothing has been decided yet")).toBeInTheDocument();
  });

  it("approves with the person's own password", async () => {
    items = [approval("ap 1", "discount")];
    open();
    await approve();
    expect(await screen.findByText("Approved. It is done.")).toBeInTheDocument();
    expect(writes()).toEqual([
      [
        "/api/v1/approvals/ap%201/decision",
        { method: "POST", body: expect.objectContaining({ decision: "approve", currentPassword: "example-pass" }) },
      ],
    ]);
  });

  it("decides a refund with its payment", async () => {
    items = [approval("rr_1", "refund", { paymentId: "pay_1" })];
    open();
    expect(await screen.findByRole("link", { name: "Open the payment" })).toHaveAttribute(
      "href",
      "/billing/payments/view?id=pay_1",
    );
    await approve();
    expect(await screen.findByText("Approved. The refund is recorded.")).toBeInTheDocument();
    expect(writes()[0]![0]).toBe("/api/v1/refund-requests/rr_1/decision");
  });

  it("only lets people take back what they asked for themself", async () => {
    items = [approval("ap_1", "expense", { requestedByMe: true, canApprove: false })];
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Take it back" }));
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: "Take it back" }).at(-1)!);
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect((writes()[0]![1] as ApiFetchOptions).body).toEqual({ decision: "decline" });
    expect(await screen.findByText("You took the request back.")).toBeInTheDocument();
  });

  it("gives whoever approves an invitation its link, once", async () => {
    items = [approval("ap_1", "owner", { amountMinor: null, currency: null, about: "Owner", personName: "Nisha" })];
    open();
    await approve();
    expect(await screen.findByText(/\/invitation#secret-token$/)).toBeInTheDocument();
  });
});
