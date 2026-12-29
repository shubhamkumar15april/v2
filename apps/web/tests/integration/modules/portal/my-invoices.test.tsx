// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { session } = vi.hoisted(() => ({
  session: {
    apiFetch: vi.fn(),
    refreshBranches: vi.fn(async () => undefined),
    user: { role: "member" },
    branchesStatus: "ready",
    branches: [] as Record<string, unknown>[],
  },
}));
vi.mock("@/shared/auth/session-context", async (importOriginal) => {
  const { withPermissions } = await import("../../../support/permissions");
  return withPermissions({
    ...(await importOriginal<typeof import("@/shared/auth/session-context")>()),
    useSession: () => session,
  });
});

import { DemoStoreProvider } from "@/demo/demo-store";
import { MyInvoices } from "@/modules/portal/components/my-invoices";

const invoices = [
  { id: "inv_1", number: "INV-1", status: "open", totalMinor: 150000, outstandingMinor: 90000, currency: "INR" },
  { id: "inv_2", number: "INV-2", status: "paid", totalMinor: 50000, outstandingMinor: 0, currency: "INR" },
];
const answer = (change: Record<string, unknown> = {}) => ({
  data: {
    id: "opr_1",
    status: "open",
    amountMinor: 90000,
    currency: "INR",
    payUrl: "https://rzp.io/i/abc",
    expiresAt: "2026-12-24T10:00:00.000Z",
    paymentId: null,
    testMode: false,
    ...change,
  },
  etag: null,
});
const settle = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

function show(onPaid = vi.fn()) {
  render(
    <DemoStoreProvider>
      <MyInvoices invoices={invoices} onPaid={onPaid} />
    </DemoStoreProvider>,
  );
  return onPaid;
}

describe("a member's invoices", () => {
  const mode = process.env.NEXT_PUBLIC_FORGE_MODE;
  beforeEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = "server";
    vi.useFakeTimers();
    session.apiFetch.mockReset();
    session.branches = [{ isCurrent: true, name: "Main", currency: "INR", timeZone: "UTC", onlinePayments: true }];
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    process.env.NEXT_PUBLIC_FORGE_MODE = mode;
  });

  it("pays all that is due, sending no amount, and says so once", async () => {
    session.apiFetch.mockResolvedValueOnce(answer()).mockResolvedValue(answer({ status: "paid", payUrl: null }));
    const onPaid = show();
    expect(screen.getAllByRole("button", { name: /Pay now/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Pay now, invoice INV-1" }));
    await settle();
    expect(session.apiFetch.mock.calls[0]).toEqual([
      "/api/v1/invoices/inv_1/online-payment",
      { method: "POST", body: {} },
    ]);
    expect(screen.getByRole("link", { name: /Open payment page/ }).getAttribute("href")).toBe("https://rzp.io/i/abc");
    expect(screen.queryByRole("button", { name: /another way/ })).toBeNull();
    expect(screen.queryByText(/Ask the member/)).toBeNull();
    await settle(4000);
    expect(onPaid).toHaveBeenCalledTimes(1);
    expect(onPaid.mock.calls[0]?.[0]).toMatch(/900.* received for invoice INV-1/);
  });

  it("closing leaves the link alone", async () => {
    session.apiFetch.mockResolvedValue(answer());
    show();
    fireEvent.click(screen.getByRole("button", { name: /Pay now/ }));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(session.apiFetch).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: /Pay now/ })).toBeTruthy();
  });

  it("offers nothing while Razorpay is not connected", () => {
    session.branches = [{ isCurrent: true, name: "Main", currency: "INR", timeZone: "UTC", onlinePayments: false }];
    show();
    expect(screen.queryByRole("button", { name: /Pay now/ })).toBeNull();
    expect(screen.getByText("INV-1")).toBeTruthy();
  });
});
