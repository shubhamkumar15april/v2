// @vitest-environment jsdom
// The refund form of a payment that came through Razorpay: which way it goes, and what the owner is told.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const session = vi.hoisted(() => ({
  apiFetch: vi.fn(),
  user: { role: "owner" },
  authenticated: true,
  branches: [] as unknown[],
  branchesStatus: "ready",
}));
vi.mock("@/shared/auth/session-context", async (original) => {
  const { withPermissions } = await import("../../../support/permissions");
  return withPermissions({
    ...(await original<typeof import("@/shared/auth/session-context")>()),
    useSession: () => session,
  });
});
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/payments/view",
  useSearchParams: () => new URLSearchParams("id=pay_1"),
}));

import { DemoStoreProvider } from "@/demo/demo-store";
import PaymentDetailScreen from "@/modules/billing/screens/payment-detail-screen";

const request = (change: Record<string, unknown>) => ({
  id: "rfr_1",
  amountMinor: 5000,
  reason: "Moved",
  status: "pending",
  failureReason: null,
  refundId: null,
  createdAt: "2026-12-24T10:00:00.000Z",
  ...change,
});
let payment: Record<string, unknown>;
let answer: unknown;

function show(change: Record<string, unknown> = {}) {
  payment = {
    id: "pay_1",
    memberId: "mem_1",
    memberName: "Asha Rao",
    memberCode: "M-1",
    amountMinor: 100000,
    currency: "INR",
    method: "razorpay",
    receivedAt: "2026-12-24T09:00:00.000Z",
    externalReference: "pay_rzp",
    note: null,
    recordedBy: "webhook:razorpay",
    createdAt: "2026-12-24T09:00:00.000Z",
    refundedMinor: 0,
    netAllocatedMinor: 0,
    unallocatedMinor: 100000,
    allocations: [],
    refunds: [],
    disclaimer: "Confirmed by Razorpay.",
    canRefundOnline: true,
    refundRequests: [],
    ...change,
  };
  render(
    <DemoStoreProvider>
      <PaymentDetailScreen />
    </DemoStoreProvider>,
  );
}
const sent = () => session.apiFetch.mock.calls.filter(([, options]) => options?.method === "POST");

async function refund() {
  fireEvent.change(await screen.findByLabelText(/amount/i), { target: { value: "50" } });
  fireEvent.change(screen.getByLabelText(/reason/i), { target: { value: "Moved" } });
  fireEvent.change(screen.getByLabelText(/password/i), { target: { value: "test-value" } });
  fireEvent.click(screen.getByRole("button", { name: /refund/i }));
  const dialog = await screen.findByRole("dialog");
  const text = dialog.textContent;
  const buttons = [...dialog.querySelectorAll("button")];
  fireEvent.click(buttons.at(-1)!);
  await waitFor(() => expect(sent()).toHaveLength(1));
  return text;
}

describe("refunding a payment that came through Razorpay", () => {
  const mode = process.env.NEXT_PUBLIC_FORGE_MODE;
  beforeEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = "server";
    session.apiFetch.mockReset();
    session.apiFetch.mockImplementation(async (_path: string, options?: { method?: string }) => ({
      data: options?.method === "POST" ? answer : payment,
      etag: null,
    }));
  });
  afterEach(() => {
    cleanup();
    process.env.NEXT_PUBLIC_FORGE_MODE = mode;
  });

  it("sends the money through Razorpay unless the owner says it was already given back", async () => {
    answer = request({ status: "pending" });
    show();
    expect(await refund()).toContain("back through Razorpay? This cannot be undone.");
    expect(sent()[0]![1].body).toMatchObject({ amountMinor: 5000, throughProvider: true });
    expect(await screen.findByText(/It is recorded once the money has gone back/)).toBeTruthy();
  });

  it("only records it when it was given back by hand", async () => {
    answer = undefined;
    show();
    fireEvent.click(await screen.findByLabelText(/I already gave the money back/));
    expect(await refund()).not.toContain("back through Razorpay?");
    expect(sent()[0]![1].body).not.toHaveProperty("throughProvider");
  });

  it("tells the owner in Razorpay's words why nothing was sent", async () => {
    answer = request({ status: "failed", failureReason: "Not enough balance." });
    show();
    await refund();
    expect(await screen.findByText("Not enough balance.")).toBeTruthy();
  });

  it("holds the form while a refund is on its way", async () => {
    show({ refundRequests: [request({})] });
    expect(await screen.findByText(/On its way/)).toBeTruthy();
    expect(screen.queryByLabelText(/password/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Check now" }));
    await waitFor(() => expect(session.apiFetch).toHaveBeenLastCalledWith(expect.any(String), { fresh: true }));
  });

  it("does not offer Razorpay when it is not connected", async () => {
    show({ canRefundOnline: false });
    expect(await screen.findByText(/is not connected now/)).toBeTruthy();
    expect(screen.queryByText("How is the money returned?")).toBeNull();
  });
});
