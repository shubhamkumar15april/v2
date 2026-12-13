"use client";

import React from "react";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, Printer, Receipt } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatMoneyMinor } from "@/lib/format";

export interface GeneratedInvoiceLine {
  id: string;
  description: string;
  quantity: number;
  amountMinor: number;
}

export interface GeneratedInvoiceDocument {
  invoiceId?: string | null;
  invoiceNumber?: string | null;
  invoiceStatus?: string | null;
  issueDate?: string | null;
  dueDate?: string | null;
  totalMinor?: number | null;
  allocatedMinor?: number | null;
  outstandingMinor?: number | null;
  lines?: GeneratedInvoiceLine[];
  receiptNumber: string;
  paymentId: string;
  branchName: string;
  memberId?: string;
  memberName: string;
  memberCode: string;
  amountPaidMinor: number;
  netAllocatedMinor: number;
  unallocatedMinor: number;
  currency: string;
  method: string;
  reference: string | null;
  issuedAt: string;
}

export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  upi_manual: "UPI",
  cash: "Cash",
  card_manual: "Card (POS)",
  bank_transfer: "Bank Transfer",
  other: "Other",
};

export function PaidInvoiceReceiptCard({
  doc,
  onBack,
  onDismiss,
  primaryActionLabel,
  onPrimaryAction,
}: {
  doc: GeneratedInvoiceDocument;
  onBack?: () => void;
  onDismiss?: () => void;
  primaryActionLabel?: string;
  onPrimaryAction?: () => void;
}) {
  const statusLabel = (doc.invoiceStatus ?? "paid").toLowerCase();
  const statusTone =
    statusLabel === "paid" ? "active" : statusLabel === "partially_paid" ? "warning" : "neutral";
  const invoiceTotal = doc.totalMinor ?? doc.amountPaidMinor;
  const allocatedTotal = doc.allocatedMinor ?? doc.netAllocatedMinor;
  const remainingDue =
    doc.outstandingMinor ?? Math.max(0, invoiceTotal - allocatedTotal);

  return (
    <Card className="forge-receipt-print space-y-5 border-2 border-[var(--color-success)]/45 bg-[var(--color-bg-surface)]">
      {/* Header Banner */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--color-border)] pb-4">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--color-success-bg)] text-[var(--color-success-text)]">
            <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-[11px] font-semibold tracking-wider text-[var(--color-success-text)] uppercase">
                Payment Successful · Invoice &amp; Receipt Generated
              </p>
              <StatusBadge tone={statusTone} label={statusLabel.replace("_", " ")} />
            </div>
            <h3 className="mt-0.5 text-lg font-bold text-[var(--color-text-primary)]">
              {doc.invoiceNumber ? `Invoice ${doc.invoiceNumber}` : `Receipt ${doc.receiptNumber}`}
            </h3>
            <p className="text-xs text-[var(--color-text-secondary)]">
              {doc.branchName} · Issued {doc.issuedAt.slice(0, 16).replace("T", " ")}
            </p>
          </div>
        </div>

        <div className="no-print flex flex-wrap gap-2">
          <Button type="button" size="sm" onClick={() => window.print()}>
            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Print Invoice &amp; Receipt</span>
          </Button>
          {doc.invoiceId ? (
            <Button asChild size="sm" variant="secondary">
              <Link href={`/billing/invoices/${doc.invoiceId}`}>Open Invoice</Link>
            </Button>
          ) : null}
          {onDismiss ? (
            <Button type="button" size="sm" variant="secondary" onClick={onDismiss}>
              Close
            </Button>
          ) : null}
        </div>
      </div>

      {/* Member + Payment Meta */}
      <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <dt className="text-xs text-[var(--color-text-secondary)]">Billed To</dt>
          <dd className="font-semibold text-[var(--color-text-primary)]">
            {doc.memberName}
            {doc.memberCode ? ` (${doc.memberCode})` : ""}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-[var(--color-text-secondary)]">Payment Method</dt>
          <dd className="font-medium text-[var(--color-text-primary)]">
            {PAYMENT_METHOD_LABELS[doc.method] ?? doc.method}
            {doc.reference ? ` · Ref: ${doc.reference}` : ""}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-[var(--color-text-secondary)]">Amount Paid</dt>
          <dd className="tabular-nums font-bold text-[var(--color-success-text)]">
            {formatMoneyMinor(doc.amountPaidMinor, doc.currency)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-[var(--color-text-secondary)]">Balance Remaining</dt>
          <dd
            className={
              remainingDue > 0
                ? "tabular-nums font-bold text-[var(--color-warning-text)]"
                : "tabular-nums font-bold text-[var(--color-success-text)]"
            }
          >
            {formatMoneyMinor(remainingDue, doc.currency)}
          </dd>
        </div>
      </dl>

      {/* Itemized Invoice Lines */}
      {doc.lines && doc.lines.length > 0 ? (
        <div className="overflow-x-auto rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/60">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--color-border)] text-[var(--color-text-secondary)]">
              <tr>
                <th className="px-3.5 py-2 font-medium">Description</th>
                <th className="px-3 py-2 text-right font-medium">Qty</th>
                <th className="px-3.5 py-2 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--color-border)]">
              {doc.lines.map((line) => (
                <tr key={line.id}>
                  <td className="px-3.5 py-2 font-medium text-[var(--color-text-primary)]">
                    {line.description}
                  </td>
                  <td className="tabular-nums px-3 py-2 text-right text-[var(--color-text-secondary)]">
                    {line.quantity}
                  </td>
                  <td className="tabular-nums px-3.5 py-2 text-right font-semibold text-[var(--color-text-primary)]">
                    {formatMoneyMinor(line.amountMinor, doc.currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {/* Summary Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3.5 py-2.5 text-xs text-[var(--color-text-secondary)]">
        <div className="flex flex-wrap items-center gap-2">
          <Receipt className="h-3.5 w-3.5 text-[var(--color-accent-text)]" aria-hidden="true" />
          <span>
            Receipt: <strong className="font-mono text-[var(--color-text-primary)]">{doc.receiptNumber}</strong>
            {" · "}
            Allocated:{" "}
            <strong className="tabular-nums text-[var(--color-text-primary)]">
              {formatMoneyMinor(doc.netAllocatedMinor, doc.currency)}
            </strong>
            {doc.unallocatedMinor > 0
              ? ` · Credit: ${formatMoneyMinor(doc.unallocatedMinor, doc.currency)}`
              : ""}
          </span>
        </div>
        <span className="font-mono text-[11px]">Pay ID: {doc.paymentId}</span>
      </div>

      {/* Course of Action Controls */}
      {(onBack || primaryActionLabel || doc.memberId) ? (
        <div className="no-print flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border)] pt-3">
          <div>
            {onBack ? (
              <Button type="button" size="sm" variant="secondary" onClick={onBack}>
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Back</span>
              </Button>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {doc.memberId ? (
              <Button asChild size="sm" variant="secondary">
                <Link href={`/members/${doc.memberId}`}>View member profile →</Link>
              </Button>
            ) : null}
            {primaryActionLabel && onPrimaryAction ? (
              <Button type="button" size="sm" onClick={onPrimaryAction}>
                {primaryActionLabel}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </Card>
  );
}
