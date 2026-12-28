"use client";

// The printable invoice and the invoice Pay now form, shared by the server and demo invoice views. Every amount is the
// API's integer minor units; nothing here computes tax (there is no GST logic; see workflow-simplification.md).
import React from "react";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { StatusBadge, invoicePaymentStatus } from "@/shared/ui/status-badge";
import { formatDate, formatDateTime, formatMoneyMinor } from "@/shared/lib/format";
import { useBranchProfile } from "@/shared/lib/use-branch-profile";
import { PAYMENT_METHOD_LABELS, type PaymentMethod } from "../../lib/payment-methods";
import { UpiPaymentQr } from "../../components/upi-payment-qr";
import {
  amountInputFromMinor,
  CollectPaymentForm,
  minorFromAmountInput,
  type PaymentFormValues,
} from "../../components/collect-payment-form";
import { useBranchToday } from "@/shared/lib/use-branch-time-zone";

export { amountInputFromMinor, minorFromAmountInput, type PaymentFormValues, type PaymentMethod };

export interface InvoiceDocumentLine {
  id: string;
  description: string;
  quantity: number;
  unitPriceMinor: number;
  amountMinor: number;
}

export interface InvoiceDocumentPayment {
  paymentId: string;
  receivedAt: string;
  method: string;
  externalReference: string | null;
  allocatedMinor: number;
}

/** What the invoice shows; the server view passes GET /invoices/{id} as is, the demo view builds the same shape. */
export interface InvoiceDocumentData {
  number: string;
  status: string;
  issueDate: string;
  dueDate: string;
  currency: string;
  memberName: string | null;
  memberCode: string | null;
  /** The names and address it was issued with; left out, today's are shown. */
  issuedAs?: { memberName: string | null; branchName: string; branchAddress: string | null };
  lines: InvoiceDocumentLine[];
  discount: { listPriceMinor: number; discountMinor: number; reason: string | null } | null;
  totalMinor: number;
  allocatedMinor: number;
  outstandingMinor: number;
  voidReason: string | null;
  payments: InvoiceDocumentPayment[];
  /** An online payment somebody can still make: the branch's own UPI QR then stays off, so nobody pays twice. */
  onlinePayment?: { id: string } | null;
}

/** Whether the desk can still collect money on this invoice. */
export function isCollectable(invoice: Pick<InvoiceDocumentData, "status" | "outstandingMinor">): boolean {
  return invoice.status !== "void" && invoice.outstandingMinor > 0;
}

export function InvoiceDocument({ invoice }: { invoice: InvoiceDocumentData }) {
  const branch = useBranchProfile();
  const today = useBranchToday();
  const money = (minor: number) => formatMoneyMinor(minor, invoice.currency);
  const tz = branch.timeZone;
  const issuedBy = invoice.issuedAs
    ? { name: invoice.issuedAs.branchName, address: invoice.issuedAs.branchAddress, details: "ready" }
    : branch;
  const showUpiQr = isCollectable(invoice) && !invoice.onlinePayment && Boolean(branch.upiVpa);
  return (
    <Card className="invoice-document space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--color-border)] pb-4">
        <div className="min-w-0">
          <p className="text-lg font-bold text-[var(--color-text-primary)]">{issuedBy.name || "Invoice"}</p>
          {issuedBy.address ? (
            <p className="mt-1 whitespace-pre-line text-sm text-[var(--color-text-secondary)]">{issuedBy.address}</p>
          ) : null}
          {issuedBy.details === "loading" ? (
            <p role="status" className="mt-1 text-xs text-[var(--color-text-secondary)]">
              Loading the branch address…
            </p>
          ) : null}
          {issuedBy.details === "error" ? (
            <div role="alert" className="mt-1 flex flex-wrap items-center gap-2 text-xs">
              <span className="text-[var(--color-danger-text)]">The branch address could not be loaded.</span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="no-print"
                onClick={() => void branch.reloadDetails()}
              >
                Try again<span className="sr-only">: branch address</span>
              </Button>
            </div>
          ) : null}
        </div>
        <div className="@md:text-right">
          <p className="text-xs font-medium text-[var(--color-text-secondary)]">Invoice</p>
          <p className="tabular-nums text-base font-bold text-[var(--color-text-primary)]">{invoice.number}</p>
          <div className="mt-1 flex @md:justify-end">
            <StatusBadge
              {...invoicePaymentStatus(invoice.status, invoice.outstandingMinor, { on: invoice.dueDate, today })}
            />
          </div>
        </div>
      </div>

      <dl className="grid gap-3 text-sm @xl:grid-cols-3">
        <div>
          <dt className="text-xs text-[var(--color-text-secondary)]">Billed to</dt>
          <dd className="font-medium text-[var(--color-text-primary)]">
            {invoice.issuedAs?.memberName ?? invoice.memberName ?? "Member"}
            {invoice.memberCode ? (
              <span className="ml-1 tabular-nums text-xs text-[var(--color-text-secondary)]">{invoice.memberCode}</span>
            ) : null}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-[var(--color-text-secondary)]">Issued</dt>
          <dd className="tabular-nums">{formatDate(invoice.issueDate, tz)}</dd>
        </div>
        <div>
          <dt className="text-xs text-[var(--color-text-secondary)]">Due</dt>
          <dd className="tabular-nums">{formatDate(invoice.dueDate, tz)}</dd>
        </div>
      </dl>

      {invoice.status === "void" ? (
        <p className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]">
          This invoice is void{invoice.voidReason ? `: ${invoice.voidReason}` : "."}
        </p>
      ) : null}

      <div className="overflow-x-auto">
        <table className="data-table">
          <caption className="sr-only">Invoice lines</caption>
          <thead>
            <tr>
              <th scope="col">Item</th>
              <th scope="col" className="text-right">
                Qty
              </th>
              <th scope="col" className="text-right">
                Unit price
              </th>
              <th scope="col" className="text-right">
                Amount
              </th>
            </tr>
          </thead>
          <tbody>
            {invoice.lines.map((line) => (
              <tr key={line.id}>
                <td>{line.description}</td>
                <td className="text-right tabular-nums">{line.quantity}</td>
                <td className="text-right tabular-nums">{money(line.unitPriceMinor)}</td>
                <td className="text-right tabular-nums">{money(line.amountMinor)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <dl className="ml-auto max-w-xs space-y-1 text-sm">
        {invoice.discount ? (
          <>
            <div className="flex justify-between gap-4">
              <dt className="text-[var(--color-text-secondary)]">Plan price</dt>
              <dd className="tabular-nums">{money(invoice.discount.listPriceMinor)}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-[var(--color-text-secondary)]">
                Discount{invoice.discount.reason ? ` (${invoice.discount.reason})` : ""}
              </dt>
              <dd className="tabular-nums">−{money(invoice.discount.discountMinor)}</dd>
            </div>
          </>
        ) : null}
        <div className="flex justify-between gap-4 border-t border-[var(--color-border)] pt-1">
          <dt className="font-semibold">Total</dt>
          <dd className="font-semibold tabular-nums">{money(invoice.totalMinor)}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-[var(--color-text-secondary)]">Paid</dt>
          <dd className="tabular-nums">{money(invoice.allocatedMinor)}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="font-bold">Outstanding</dt>
          <dd className="font-bold tabular-nums">{money(invoice.outstandingMinor)}</dd>
        </div>
      </dl>

      <section aria-labelledby="invoice-payments-heading" className="space-y-2">
        <h2 id="invoice-payments-heading" className="text-sm font-semibold text-[var(--color-text-primary)]">
          Payments
        </h2>
        {invoice.payments.length === 0 ? (
          <p className="text-sm text-[var(--color-text-secondary)]">No payments yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Received</th>
                  <th scope="col">Method</th>
                  <th scope="col">Reference</th>
                  <th scope="col" className="text-right">
                    Applied
                  </th>
                </tr>
              </thead>
              <tbody>
                {invoice.payments.map((payment) => (
                  <tr key={payment.paymentId}>
                    <td className="tabular-nums">{formatDateTime(payment.receivedAt, tz)}</td>
                    <td>{PAYMENT_METHOD_LABELS[payment.method] ?? payment.method}</td>
                    <td className="tabular-nums">{payment.externalReference ?? "—"}</td>
                    <td className="text-right tabular-nums">{money(payment.allocatedMinor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {showUpiQr ? (
        <UpiPaymentQr amountMinor={invoice.outstandingMinor} currency={invoice.currency} note={invoice.number} />
      ) : null}
    </Card>
  );
}

/** Pay now on an invoice: the shared payment form, titled and noted with the invoice number. */
export function InvoicePaymentForm({
  invoiceNumber,
  ...rest
}: Omit<React.ComponentProps<typeof CollectPaymentForm>, "title" | "qrNote"> & { invoiceNumber: string }) {
  return <CollectPaymentForm title={`Collect payment for ${invoiceNumber}`} qrNote={invoiceNumber} {...rest} />;
}
