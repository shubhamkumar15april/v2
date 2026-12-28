// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/billing",
  useSearchParams: () => new URLSearchParams(),
}));

import { SessionProvider } from "@/shared/auth/session-context";
import { DemoStoreProvider, useDemoStore } from "@/demo/demo-store";
import { UpiPaymentQr } from "@/modules/billing";
import { DemoInvoiceDetailView, demoInvoicePayments } from "@/modules/billing/screens/invoice-detail/demo-view";
import { InvoiceDocument, type InvoiceDocumentData } from "@/modules/billing/screens/invoice-detail/shared";
import { amountInputFromMinor, minorFromAmountInput } from "@/modules/billing";
import { DemoBranchInvoiceProfileForm } from "@/modules/organization/components/branch-invoice-profile-fields";
import { createInitialDemoState } from "@/demo/demo-fixtures";

const invoiceData: InvoiceDocumentData = {
  number: "INV-1",
  status: "paid",
  issueDate: "2026-12-01",
  dueDate: "2026-12-01",
  currency: "INR",
  totalMinor: 1000,
  allocatedMinor: 1000,
  outstandingMinor: 0,
  voidReason: null,
  discount: null,
  memberName: null,
  memberCode: "M-1",
  lines: [],
  payments: [],
};

async function renderDemo(node: React.ReactNode) {
  const view = render(
    <SessionProvider>
      <DemoStoreProvider>{node}</DemoStoreProvider>
    </SessionProvider>,
  );
  await act(async () => {
    await Promise.resolve();
  });
  return view;
}

/** Sets the demo branch's UPI payee through the store, as Settings › Branch & policies does. */
function SetPayee({ vpa, name }: { vpa: string; name: string }) {
  const { updateBranchProfile } = useDemoStore();
  return (
    <button
      type="button"
      onClick={() => updateBranchProfile({ address: "12 MG Road, Pune", upiVpa: vpa, upiPayeeName: name })}
    >
      set payee
    </button>
  );
}

function intentOf(svg: Element): URLSearchParams {
  const intent = svg.getAttribute("data-upi-intent") ?? "";
  expect(intent.startsWith("upi://pay?")).toBe(true);
  return new URLSearchParams(intent.slice("upi://pay?".length));
}

describe("UPI payment QR (demo mode)", () => {
  const originalMode = process.env.NEXT_PUBLIC_FORGE_MODE;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = "demo";
    window.sessionStorage.clear();
  });

  afterEach(() => {
    cleanup();
    if (originalMode === undefined) delete process.env.NEXT_PUBLIC_FORGE_MODE;
    else process.env.NEXT_PUBLIC_FORGE_MODE = originalMode;
  });

  it("lets an owner type the UPI ID right there, then shows the QR, without a trip to Settings", async () => {
    await renderDemo(<UpiPaymentQr amountMinor={50000} currency="INR" note="INV-1" />);
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    const field = screen.getByLabelText(/UPI ID once/);
    fireEvent.change(field, { target: { value: "not a upi id" } });
    fireEvent.click(screen.getByRole("button", { name: "Save UPI ID" }));
    expect(screen.getByRole("alert").textContent).toContain("yourgym@okaxis");
    fireEvent.change(field, { target: { value: "forgegym@okaxis" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(intentOf(screen.getByRole("img", { name: /UPI QR to pay/ })).get("pa")).toBe("forgegym@okaxis");
  });

  it("shows a QR for the exact amount once a UPI ID is set, and says scanning records nothing", async () => {
    await renderDemo(
      <>
        <SetPayee vpa="forgegym@okaxis" name="Forge Gym" />
        <UpiPaymentQr amountMinor={149950} currency="INR" note="INV-2026-000004" />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "set payee" }));
    const qr = screen.getByRole("img", { name: /UPI QR to pay/ });
    const params = intentOf(qr);
    expect(params.get("pa")).toBe("forgegym@okaxis");
    expect(params.get("pn")).toBe("Forge Gym");
    expect(params.get("am")).toBe("1499.50");
    expect(params.get("cu")).toBe("INR");
    expect(params.get("tn")).toBe("INV-2026-000004");
    expect(qr.querySelector("path")?.getAttribute("d")).toMatch(/^M\d+ \d+h1v1h-1z/);
    expect(screen.getByText(/Scanning records nothing/)).toBeTruthy();
  });

  it("prints an invoice with the names it was issued with, and today's when those were not kept", async () => {
    const invoice = { ...invoiceData, memberName: "Asha Married" };
    const issuedAs = { memberName: "Asha Rao", branchName: "Old Gym", branchAddress: "1 Old Road" };
    const view = await renderDemo(<InvoiceDocument invoice={{ ...invoice, issuedAs }} />);
    for (const text of ["Asha Rao", "Old Gym", "1 Old Road"]) expect(view.container.textContent).toContain(text);
    expect(view.container.textContent).not.toContain("Asha Married");
    view.unmount();
    const older = await renderDemo(<InvoiceDocument invoice={invoice} />);
    expect(older.container.textContent).toContain("Asha Married");
    expect(older.container.textContent).toContain(createInitialDemoState().branch.name);
  });

  it("explains instead of drawing a QR for a non-INR amount or a zero amount", async () => {
    await renderDemo(
      <>
        <SetPayee vpa="forgegym@okaxis" name="Forge Gym" />
        <UpiPaymentQr amountMinor={1000} currency="USD" />
        <UpiPaymentQr amountMinor={0} currency="INR" />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "set payee" }));
    expect(screen.getByTestId("upi-qr-currency").textContent).toContain("INR amounts only");
    expect(screen.getByTestId("upi-qr-amount").textContent).toContain("above zero");
  });

  it("saves the invoice address and UPI ID from the demo settings form, rejecting an invalid UPI ID", async () => {
    await renderDemo(
      <>
        <DemoBranchInvoiceProfileForm canEdit editing />
        <UpiPaymentQr amountMinor={1000} currency="INR" />
      </>,
    );
    const vpa = screen.getByLabelText("UPI ID (VPA)");
    fireEvent.change(vpa, { target: { value: "not-a-upi" } });
    expect(screen.getByText("Invalid UPI ID.")).toBeTruthy();
    const save = screen.getByRole("button", { name: /Save invoice & UPI details/ });
    expect((save as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(vpa, { target: { value: "forgegym@okaxis" } });
    fireEvent.change(screen.getByLabelText("Address on invoices"), { target: { value: "12 MG Road, Pune" } });
    fireEvent.click(save);
    expect(screen.getByRole("status").textContent).toContain("saved");
    expect(intentOf(screen.getByRole("img", { name: /UPI QR to pay/ })).get("pa")).toBe("forgegym@okaxis");
  });

  it("prints the invoice with the branch address and payment history, and offers the QR while money is due", async () => {
    await renderDemo(
      <>
        <SetPayee vpa="forgegym@okaxis" name="Forge Gym" />
        <DemoInvoiceDetailView id="inv_02" />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "set payee" }));
    const payments = screen.getByRole("region", { name: "Payments" });
    expect(within(payments).getByText("UPI-4410")).toBeTruthy();
    expect(screen.getByText("12 MG Road, Pune")).toBeTruthy();
    // inv_02 is paid in full: no QR and no Pay now.
    expect(screen.queryByRole("img", { name: /UPI QR to pay/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Pay now/ })).toBeNull();

    cleanup();
    await renderDemo(<DemoInvoiceDetailView id="inv_04" />);
    expect(screen.getByText("No payments yet.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Pay now/ }));
    expect((screen.getByLabelText(/^Amount/) as HTMLInputElement).value).toBe("2800");
    fireEvent.click(screen.getByRole("radio", { name: /^Paid another way/ }));
    fireEvent.change(screen.getByLabelText("How was it paid?"), { target: { value: "upi_manual" } });
    expect(screen.getByRole("button", { name: "Record UPI payment" })).toBeTruthy();

    // Pay online: a QR code, then the payment appears on the invoice by itself.
    fireEvent.click(screen.getByRole("radio", { name: /^Pay now/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Pay now .*2,800/ }));
    expect(screen.getByRole("img", { name: /QR code to pay .*2,800.* online/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Simulate the payment/ }));
    expect(screen.getByText("Payment recorded. The invoice below is updated.")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Payments" })).getByText("Online (Razorpay)")).toBeTruthy();
  });
});

describe("invoice helpers", () => {
  it("converts between minor units and the amount input exactly", () => {
    expect(amountInputFromMinor(280000)).toBe("2800");
    expect(amountInputFromMinor(149905)).toBe("1499.05");
    expect(minorFromAmountInput("1499.05")).toBe(149905);
    expect(minorFromAmountInput(" 0.1 ")).toBe(10);
    expect(minorFromAmountInput("19.999")).toBeNull();
    expect(minorFromAmountInput("0")).toBeNull();
    expect(minorFromAmountInput("-5")).toBeNull();
    expect(minorFromAmountInput("1e3")).toBeNull();
  });

  it("follows the currency: no decimals for JPY, three for KWD", () => {
    expect(amountInputFromMinor(1500, "JPY")).toBe("1500");
    expect(minorFromAmountInput("1500", "JPY")).toBe(1500);
    expect(minorFromAmountInput("1500.5", "JPY")).toBeNull();
    expect(amountInputFromMinor(12345, "KWD")).toBe("12.345");
    expect(minorFromAmountInput("12.345", "KWD")).toBe(12345);
    expect(minorFromAmountInput("12.3456", "KWD")).toBeNull();
  });

  it("lists the demo payments applied to an invoice, as GET /invoices/{id} does", () => {
    const state = createInitialDemoState();
    expect(demoInvoicePayments(state, "inv_02")).toEqual([
      expect.objectContaining({ paymentId: "pay_02", method: "upi_manual", allocatedMinor: 720000 }),
    ]);
    expect(demoInvoicePayments(state, "inv_04")).toEqual([]);
  });
});
