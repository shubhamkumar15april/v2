// @vitest-environment jsdom
// Pay now against the API: what is sent, when it is sent, and what the desk sees.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ApiProblemError } from "@/shared/api/client";

const session = vi.hoisted(() => ({
  apiFetch: vi.fn(),
  refreshBranches: vi.fn(async () => undefined),
  user: { role: "owner" },
  branches: [] as Record<string, unknown>[],
  branchesStatus: "ready",
}));
vi.mock("@/shared/auth/session-context", async (original) => {
  const { withPermissions } = await import("../../../support/permissions");
  return withPermissions({
    ...(await original<typeof import("@/shared/auth/session-context")>()),
    useSession: () => session,
  });
});

import { DemoStoreProvider } from "@/demo/demo-store";
import { CollectPaymentForm, type OnlinePaymentResult } from "@/modules/billing";

const PATH = "/api/v1/invoices/inv_1/online-payment";
const request = (change: Record<string, unknown> = {}) => ({
  data: {
    id: "opr_1",
    status: "open",
    amountMinor: 150000,
    currency: "INR",
    payUrl: "https://rzp.io/i/abc",
    expiresAt: "2026-12-24T10:00:00.000Z",
    paymentId: null,
    testMode: false,
    ...change,
  },
  etag: null,
});
const problem = (status: number, detail: string) =>
  new ApiProblemError(status, { type: "x", title: "x", status, detail } as never);
const bodies = () => session.apiFetch.mock.calls.map(([, options]) => options.body);
const settle = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

function show(
  options: { onPaid?: (r: OnlinePaymentResult) => void; waiting?: { id: string; amountMinor: number } } = {},
) {
  render(
    <DemoStoreProvider>
      <CollectPaymentForm
        idPrefix="t"
        title="Collect"
        qrNote="INV-1"
        currency="INR"
        outstandingMinor={150000}
        online={{
          invoices: [{ id: "inv_1", number: "INV-1", outstandingMinor: 150000 }],
          waiting: options.waiting,
          onPaid: options.onPaid ?? (() => undefined),
        }}
        onSubmit={() => null}
      />
    </DemoStoreProvider>,
  );
}

describe("Pay now", () => {
  const mode = process.env.NEXT_PUBLIC_FORGE_MODE;
  beforeEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = "server";
    vi.useFakeTimers();
    session.apiFetch.mockReset();
    session.refreshBranches.mockClear();
    session.user = { role: "owner" };
    session.branchesStatus = "ready";
    session.branches = [{ isCurrent: true, name: "Main", currency: "INR", timeZone: "UTC", onlinePayments: true }];
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    process.env.NEXT_PUBLIC_FORGE_MODE = mode;
  });

  it("is the first choice when connected: shows the QR code, keeps checking and reports the payment once", async () => {
    session.apiFetch
      .mockResolvedValueOnce(request())
      .mockResolvedValueOnce(request())
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(request({ status: "paid", payUrl: null, paymentId: "pay_1" }));
    const onPaid = vi.fn();
    show({ onPaid });
    fireEvent.click(screen.getByRole("button", { name: /^Pay now .*1,500/ }));
    await settle();
    expect(session.apiFetch.mock.calls[0]).toEqual([PATH, { method: "POST", body: { amountMinor: 150000 } }]);
    expect(screen.getByRole("img", { name: /QR code to pay .*1,500/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Open payment page/ }).getAttribute("href")).toBe("https://rzp.io/i/abc");
    expect(screen.queryByText(/Test mode/)).toBeNull();

    await settle(4000);
    await settle(4000);
    expect(screen.getByText(/Could not check just now/)).toBeTruthy();
    expect(onPaid).not.toHaveBeenCalled();
    await settle(4000);
    expect(onPaid).toHaveBeenCalledTimes(1);
    expect(onPaid).toHaveBeenCalledWith({
      invoiceId: "inv_1",
      paymentId: "pay_1",
      amountMinor: 150000,
      currency: "INR",
    });
    // Nothing more is asked once it is paid.
    const calls = session.apiFetch.mock.calls.length;
    await settle(60_000);
    expect(session.apiFetch.mock.calls.length).toBe(calls);
    expect(bodies().slice(1)).toEqual([{ requestId: "opr_1" }, { requestId: "opr_1" }, { requestId: "opr_1" }]);
  });

  it("resumes a waiting request without starting another, and pauses after fifteen minutes", async () => {
    session.apiFetch.mockResolvedValue(request({ testMode: true }));
    show({ waiting: { id: "opr_1", amountMinor: 150000 } });
    await settle();
    expect(bodies()).toEqual([{ requestId: "opr_1" }]);
    expect(screen.getByText(/Test mode/)).toBeTruthy();
    await settle(16 * 60_000);
    expect(screen.getByText("Checking has paused.")).toBeTruthy();
    const calls = session.apiFetch.mock.calls.length;
    await settle(5 * 60_000);
    expect(session.apiFetch.mock.calls.length).toBe(calls);
    fireEvent.click(screen.getByRole("button", { name: "Check now" }));
    await settle();
    expect(session.apiFetch.mock.calls.length).toBe(calls + 1);
    expect(screen.getByText(/Waiting for the payment/)).toBeTruthy();
  });

  it("stops the link before another method, unless the member had just paid", async () => {
    session.apiFetch.mockResolvedValueOnce(request()).mockResolvedValueOnce(request({ status: "cancelled" }));
    show();
    fireEvent.click(screen.getByRole("button", { name: /^Pay now/ }));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Take it another way" }));
    await settle();
    expect(bodies()[1]).toEqual({ requestId: "opr_1", cancel: true });
    // The desk has to say how it was paid: nothing is recorded as UPI or cash by default.
    expect(screen.getByLabelText("How was it paid?")).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Choose how it was paid.");
    fireEvent.change(screen.getByLabelText("How was it paid?"), { target: { value: "upi_manual" } });
    expect(screen.getByRole("button", { name: "Record UPI payment" })).toBeTruthy();
    cleanup();

    const onPaid = vi.fn();
    session.apiFetch
      .mockResolvedValueOnce(request())
      .mockResolvedValueOnce(request({ status: "paid", paymentId: "pay_2" }));
    show({ onPaid });
    fireEvent.click(screen.getByRole("button", { name: /^Pay now/ }));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Take it another way" }));
    await settle();
    expect(onPaid).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Record payment" })).toBeNull();
  });

  it("warns not to take the money twice when a payment no longer fits, and shows a refusal", async () => {
    session.apiFetch.mockResolvedValueOnce(request({ status: "review" }));
    show();
    fireEvent.click(screen.getByRole("button", { name: /^Pay now/ }));
    await settle();
    expect(screen.getByRole("alert").textContent).toContain("Do not take the money again");
    cleanup();

    session.apiFetch.mockRejectedValueOnce(problem(409, "Razorpay refused the payment: Amount too high."));
    show();
    fireEvent.click(screen.getByRole("button", { name: /^Pay now/ }));
    await settle();
    expect(screen.getByRole("alert").textContent).toContain("Amount too high");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("does not ask to connect Razorpay again while the branch details are unknown", async () => {
    session.branches = [];
    session.branchesStatus = "loading";
    show();
    expect(screen.getByTestId("online-payment-loading")).toHaveTextContent("Checking whether Pay now is connected");
    expect(screen.queryByTestId("online-payment-setup")).toBeNull();
    cleanup();
    session.branchesStatus = "error";
    show();
    expect(screen.queryByTestId("online-payment-setup")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Try again/ }));
    expect(session.refreshBranches).toHaveBeenCalledTimes(1);
  });

  it("lets an owner connect Razorpay in the payment form, and tells others to ask", async () => {
    session.branches = [{ isCurrent: true, name: "Main", currency: "INR", timeZone: "UTC", onlinePayments: false }];
    show();
    // Pay now stays the first choice and explains itself; no manual method is on show.
    expect(screen.getByRole("radio", { name: /^Pay now/ })).toBeChecked();
    expect(screen.queryByLabelText("How was it paid?")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Pay now/ }));
    expect(screen.getByRole("alert").textContent).toContain("Connect Razorpay first");
    expect(session.apiFetch).not.toHaveBeenCalled();

    session.apiFetch.mockResolvedValueOnce({ data: { item: {} }, etag: null });
    fireEvent.change(screen.getByLabelText("Razorpay Key ID"), { target: { value: " rzp_test_abcdef123456 " } });
    fireEvent.change(screen.getByLabelText("Razorpay Key Secret"), { target: { value: "example-key-secret" } });
    fireEvent.change(screen.getByLabelText("Your Forge password"), { target: { value: "example-password" } });
    fireEvent.keyDown(screen.getByLabelText("Your Forge password"), { key: "Enter" });
    await settle();
    expect(session.apiFetch).toHaveBeenCalledWith("/api/v1/integrations/providers/payment", {
      method: "PUT",
      body: {
        provider: "razorpay",
        enabled: true,
        keyId: "rzp_test_abcdef123456",
        keySecret: "example-key-secret",
        currentPassword: "example-password",
      },
    });
    expect(session.refreshBranches).toHaveBeenCalled();
    cleanup();

    session.user = { role: "reception" };
    show();
    expect(screen.getByText(/Ask an owner to connect Razorpay/)).toBeTruthy();
    expect(screen.queryByLabelText("Razorpay Key ID")).toBeNull();
  });
});
