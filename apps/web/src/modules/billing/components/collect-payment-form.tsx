"use client";

// The one payment form the desk sees wherever it collects money: invoice detail, the counter and member detail.
// Amounts are integer minor units parsed from the typed text (no float rounding); the UPI QR follows the amount.
import React, { useState } from "react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { currencyDigits, isMajorAmount } from "@/shared/lib/money";
import { formatMoneyMinor } from "@/shared/lib/format";
import { useBranchProfile } from "@/shared/lib/use-branch-profile";
import type { OnlinePaymentResult } from "../lib/use-online-payment";
import { CHOOSE_MANUAL_METHOD, type PaymentMethod, type PaymentPick } from "../lib/payment-methods";
import { OnlinePaymentPanel } from "./online-payment-panel";
import { PaymentMethodPicker } from "./payment-method-picker";
import { OnlinePaymentSetup } from "./payment-setup";
import { UpiPaymentQr } from "./upi-payment-qr";

export interface PaymentFormValues {
  amountMinor: number;
  method: PaymentMethod;
  externalReference: string | null;
}

/** "1499" or "1499.50" (INR), "1499" (JPY) for the amount input, from minor units (integer arithmetic, no float rounding). */
export function amountInputFromMinor(minor: number, currency = "INR"): string {
  const digits = currencyDigits(currency);
  const unit = 10 ** digits;
  const fraction = minor % unit;
  const whole = String(Math.floor(minor / unit));
  return fraction === 0 ? whole : `${whole}.${String(fraction).padStart(digits, "0")}`;
}

/** Minor units from the amount input, or null when it is not a positive amount with at most the currency's decimals. */
export function minorFromAmountInput(value: string, currency = "INR"): number | null {
  const text = value.trim();
  if (!isMajorAmount(text, currency)) return null;
  const digits = currencyDigits(currency);
  const [whole, fraction = ""] = text.split(".");
  const minor = Number(whole) * 10 ** digits + Number(fraction.padEnd(digits, "0"));
  return Number.isSafeInteger(minor) && minor > 0 ? minor : null;
}

/** An open invoice the member can pay online; each online payment is for one invoice. */
export interface PayableInvoice {
  id: string;
  number: string;
  outstandingMinor: number;
}

/** What Pay now needs. Forms without it take only payments the desk records. */
export interface OnlineCollection {
  /** Null while they load. */
  invoices: readonly PayableInvoice[] | null;
  onPaid: (result: OnlinePaymentResult) => void;
  /** Continue this request instead of showing the form. */
  waiting?: { id: string; amountMinor: number } | null;
  /** Start the online payment at once, for the first invoice and the amount given. */
  startNow?: boolean;
}

const cap = (amountMinor: number, invoice: PayableInvoice | undefined) =>
  invoice ? Math.min(amountMinor, invoice.outstandingMinor) : amountMinor;

/**
 * Collect a payment. Pay now is the first choice: the form gives way to the payment's QR code and closes by itself once
 * paid; until Razorpay is connected, the form says how. "Paid another way" records what the desk received; `onSubmit`
 * returns an error message, or null once recorded. `qrNote` is the UPI transaction note (invoice number or member code).
 */
export function CollectPaymentForm({
  idPrefix,
  title,
  qrNote,
  currency,
  outstandingMinor,
  online,
  onSubmit,
  onCancel,
  cancelLabel = "Cancel",
}: {
  idPrefix: string;
  title: string;
  qrNote: string;
  currency: string;
  outstandingMinor: number;
  online?: OnlineCollection;
  onSubmit: (values: PaymentFormValues) => Promise<string | null> | string | null;
  /** `linkOpen`: the desk left while an online payment was still waiting. */
  onCancel?: (linkOpen: boolean) => void;
  cancelLabel?: string;
}) {
  const { onlinePayments: connected, details } = useBranchProfile();
  const invoices = online?.invoices ?? [];
  const [paying, setPaying] = useState<{ invoiceId: string; amountMinor: number; requestId: string | null } | null>(
    () => {
      const first = online?.invoices?.[0];
      if (!first) return null;
      if (online?.waiting) {
        return { invoiceId: first.id, amountMinor: online.waiting.amountMinor, requestId: online.waiting.id };
      }
      return online?.startNow
        ? { invoiceId: first.id, amountMinor: cap(outstandingMinor, first), requestId: null }
        : null;
    },
  );
  const [method, setMethod] = useState<PaymentPick>(online ? "razorpay" : "manual");
  const [invoiceId, setInvoiceId] = useState("");
  // Null until typed: the amount then follows what is due on the chosen invoice.
  const [typedAmount, setTypedAmount] = useState<string | null>(null);
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const payOnline = method === "razorpay";
  const invoice = invoices.find((i) => i.id === invoiceId) ?? invoices[0];
  const dueMinor = payOnline ? cap(outstandingMinor, invoice) : outstandingMinor;
  const amount = typedAmount ?? (dueMinor > 0 ? amountInputFromMinor(dueMinor, currency) : "");
  const amountMinor = minorFromAmountInput(amount, currency);

  const startOnline = (): string | null => {
    if (details !== "ready") return "Pay now is not ready yet. Try again, or choose another payment method.";
    if (!connected) return "Connect Razorpay first, or choose another payment method.";
    if (online?.invoices === null) return "The open invoices are still loading.";
    if (!invoice) return "There is no open invoice to pay online. Choose another payment method.";
    if (amountMinor !== null && amountMinor > invoice.outstandingMinor) {
      return `${invoice.number} has only ${formatMoneyMinor(invoice.outstandingMinor, currency)} due.`;
    }
    setPaying({ invoiceId: invoice.id, amountMinor: amountMinor ?? 0, requestId: null });
    return null;
  };

  if (paying && online) {
    return (
      <Card className="no-print space-y-4 border border-[var(--color-accent)]/40">
        <CardTitle className="text-base">{title}</CardTitle>
        <OnlinePaymentPanel
          invoiceId={paying.invoiceId}
          amountMinor={paying.amountMinor}
          currency={currency}
          requestId={paying.requestId}
          onPaid={online.onPaid}
          onStopped={() => {
            setPaying(null);
            setMethod("manual");
          }}
          onClose={onCancel ? () => onCancel(true) : undefined}
          closeLabel={cancelLabel === "Cancel" ? "Close" : cancelLabel}
        />
      </Card>
    );
  }

  const fieldClass = "field w-full";
  const selectClass = `${fieldClass} bg-[var(--color-bg-subtle)]`;
  return (
    <Card className="no-print space-y-4 border border-[var(--color-accent)]/40">
      <CardTitle className="text-base">{title}</CardTitle>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (amountMinor === null) {
            setError("Enter a positive payment amount.");
            return;
          }
          if (payOnline) {
            setError(startOnline());
            return;
          }
          if (method === "manual") {
            setError(CHOOSE_MANUAL_METHOD);
            return;
          }
          setBusy(true);
          setError(null);
          try {
            const problem = await onSubmit({ amountMinor, method, externalReference: reference.trim() || null });
            if (problem) setError(problem);
          } finally {
            setBusy(false);
          }
        }}
        className="space-y-3"
      >
        <PaymentMethodPicker
          idPrefix={idPrefix}
          value={method}
          manualOnly={!online}
          onChange={(next) => {
            setMethod(next);
            setError(null);
          }}
        />
        <div className="grid gap-3 @xl:grid-cols-2">
          <div>
            <label htmlFor={`${idPrefix}-amt`} className="mb-1 block text-xs font-medium">
              Amount ({currency})
            </label>
            <input
              id={`${idPrefix}-amt`}
              inputMode="decimal"
              required
              value={amount}
              onChange={(e) => setTypedAmount(e.target.value)}
              className={`${fieldClass} tabular-nums`}
            />
          </div>
          {payOnline ? (
            invoices.length > 1 ? (
              <div>
                <label htmlFor={`${idPrefix}-invoice`} className="mb-1 block text-xs font-medium">
                  Invoice
                </label>
                <select
                  id={`${idPrefix}-invoice`}
                  value={invoice?.id ?? ""}
                  onChange={(e) => {
                    setInvoiceId(e.target.value);
                    setTypedAmount(null);
                  }}
                  className={selectClass}
                >
                  {invoices.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.number} · {formatMoneyMinor(i.outstandingMinor, currency)}
                    </option>
                  ))}
                </select>
              </div>
            ) : null
          ) : (
            <div>
              <label htmlFor={`${idPrefix}-ref`} className="mb-1 block text-xs font-medium">
                Reference / UTR
              </label>
              <input
                id={`${idPrefix}-ref`}
                placeholder="Optional reference"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                className={fieldClass}
              />
            </div>
          )}
        </div>
        {payOnline && !connected ? <OnlinePaymentSetup idPrefix={`${idPrefix}-connect`} /> : null}
        {payOnline && connected ? (
          <p className="text-xs text-[var(--color-text-secondary)]">
            A QR code opens next. The payment is recorded by itself once the member has paid.
          </p>
        ) : null}
        {method === "upi_manual" ? (
          <UpiPaymentQr amountMinor={amountMinor ?? 0} currency={currency} note={qrNote} compact />
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-[var(--color-danger-text)]">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy}>
            {busy
              ? "Recording…"
              : payOnline
                ? `Pay now${amountMinor ? ` ${formatMoneyMinor(amountMinor, currency)}` : ""}`
                : `Record ${method === "upi_manual" ? "UPI " : ""}payment`}
          </Button>
          {onCancel ? (
            <Button type="button" variant="secondary" disabled={busy} onClick={() => onCancel(false)}>
              {cancelLabel}
            </Button>
          ) : null}
        </div>
      </form>
    </Card>
  );
}
