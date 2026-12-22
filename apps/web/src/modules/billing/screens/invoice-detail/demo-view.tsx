"use client";

import React, { useState } from "react";
import Link from "next/link";
import { CreditCard, Printer } from "lucide-react";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge, invoicePaymentStatus } from "@/shared/ui/status-badge";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { useDemoStore } from "@/demo/demo-store";
import type { DemoPayment } from "@/demo/types";
import { formatMoneyMinor, formatDate } from "@/shared/lib/format";
import { RequiredMark } from "@/shared/ui/required-mark";

export function DemoInvoiceDetailView({ id }: { id: string }) {
  const { state, getInvoiceAllocatedMinor, getInvoiceOutstandingMinor, voidInvoice, recordPayment } = useDemoStore();
  const [voidOpen, setVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState("");
  const [payOpen, setPayOpen] = useState(false);
  const [payMajor, setPayMajor] = useState("0");
  const [payMethod, setPayMethod] = useState<DemoPayment["method"]>("upi_manual");
  const [payReference, setPayReference] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);

  const inv = state.invoices.find((i) => i.id === id);
  if (!inv) {
    return <PageHeader title="Invoice not found" backHref="/billing" />;
  }

  const member = state.members.find((m) => m.id === inv.memberId);
  const allocated = getInvoiceAllocatedMinor(inv.id);
  const outstanding = getInvoiceOutstandingMinor(inv.id);

  return (
    <div className="space-y-6">
      <PageHeader
        title={inv.number}
        subtitle={`${member ? `${member.firstName} ${member.lastName}` : inv.memberId} · Issue ${formatDate(inv.issueDate)} · Due ${formatDate(inv.dueDate)}`}
        breadcrumbs={[{ label: "Billing", href: "/billing" }, { label: inv.number }]}
        status={<StatusBadge {...invoicePaymentStatus(inv.status, outstanding)} />}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="secondary" onClick={() => window.print()}>
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Print invoice</span>
            </Button>
            {inv.status !== "void" && outstanding > 0 ? (
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setPayMajor((outstanding / 100).toFixed(2).replace(/\.00$/, ""));
                  setPayOpen((v) => !v);
                }}
              >
                <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Pay now</span>
              </Button>
            ) : null}
            {member ? (
              <Button asChild size="sm" variant="secondary">
                <Link href={`/members/view?id=${member.id}`}>Member profile →</Link>
              </Button>
            ) : null}
            {(state.activeRole === "owner" || state.activeRole === "manager") && inv.status !== "void" ? (
              <Button type="button" size="sm" variant="danger" onClick={() => setVoidOpen(true)}>
                Void invoice
              </Button>
            ) : null}
          </div>
        }
      />

      {feedback ? (
        <p
          role="status"
          className="rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-3 text-sm text-[var(--color-text-primary)]"
        >
          {feedback}
        </p>
      ) : null}

      {payOpen && inv.status !== "void" && outstanding > 0 ? (
        <Card className="no-print space-y-3 border border-[var(--color-accent)]/40">
          <CardTitle className="text-base">Pay Invoice {inv.number}</CardTitle>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const amountMinor = Math.round(Number(payMajor || "0") * 100);
              if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
                setFeedback("Enter a positive payment amount.");
                return;
              }
              const res = recordPayment({
                memberId: inv.memberId,
                amountMinor,
                method: payMethod,
                externalReference: payReference.trim() || null,
              });
              if (!res.ok) {
                setFeedback(res.error ?? "Payment failed.");
                return;
              }
              setPayOpen(false);
              setPayReference("");
              setFeedback("Payment recorded! Invoice updated below.");
            }}
            className="grid gap-3 sm:grid-cols-4"
          >
            <div>
              <label htmlFor="demo-inv-pay-amt" className="mb-1 block text-xs font-medium">
                Amount ({inv.currency})
              </label>
              <input
                id="demo-inv-pay-amt"
                type="number"
                step="0.01"
                min="0.01"
                required
                value={payMajor}
                onChange={(e) => setPayMajor(e.target.value)}
                className="min-h-10 w-full rounded border border-[var(--color-border)] px-2.5 text-sm tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="demo-inv-pay-method" className="mb-1 block text-xs font-medium">
                Method
              </label>
              <select
                id="demo-inv-pay-method"
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value as DemoPayment["method"])}
                className="min-h-10 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2.5 text-sm"
              >
                <option value="upi_manual">UPI</option>
                <option value="cash">Cash</option>
                <option value="card_manual">Card (POS)</option>
                <option value="bank_transfer">Bank transfer</option>
                <option value="other">Other</option>
              </select>
            </div>
            <div>
              <label htmlFor="demo-inv-pay-ref" className="mb-1 block text-xs font-medium">
                Reference / UTR
              </label>
              <input
                id="demo-inv-pay-ref"
                placeholder="Optional reference"
                value={payReference}
                onChange={(e) => setPayReference(e.target.value)}
                className="min-h-10 w-full rounded border border-[var(--color-border)] px-2.5 text-sm"
              />
            </div>
            <div className="flex items-end gap-2">
              <Button type="submit" className="flex-1">
                Confirm payment
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      <Card>
        <CardTitle>Lines &amp; totals</CardTitle>
        <ul className="mt-3 space-y-2 text-sm">
          {inv.lines.map((line) => (
            <li key={line.id} className="flex justify-between border-b border-[var(--color-border)] pb-2">
              <span>
                {line.description} × {line.quantity}
              </span>
              <span className="tabular-nums">{formatMoneyMinor(line.amountMinor, inv.currency)}</span>
            </li>
          ))}
        </ul>
        <dl className="mt-4 space-y-1 text-sm">
          <div className="flex justify-between">
            <dt>Total</dt>
            <dd className="tabular-nums font-semibold">{formatMoneyMinor(inv.totalMinor, inv.currency)}</dd>
          </div>
          <div className="flex justify-between">
            <dt>Net allocated</dt>
            <dd className="tabular-nums">{formatMoneyMinor(allocated, inv.currency)}</dd>
          </div>
          <div className="flex justify-between">
            <dt>Outstanding</dt>
            <dd className="tabular-nums font-bold">{formatMoneyMinor(outstanding, inv.currency)}</dd>
          </div>
        </dl>
      </Card>

      <ConfirmDialog
        open={voidOpen}
        onOpenChange={setVoidOpen}
        title={`Void ${inv.number}`}
        description="Voiding is allowed only when net allocations equal zero."
        consequence={`Invoice total ${formatMoneyMinor(inv.totalMinor, inv.currency)} will be voided.`}
        confirmLabel={`Void ${inv.number}`}
        onConfirm={() => {
          const res = voidInvoice(inv.id, voidReason);
          setFeedback(res.ok ? "Invoice voided." : (res.error ?? "Void rejected."));
          setVoidOpen(false);
        }}
      >
        <label htmlFor="void-reason" className="mb-1 block text-xs font-medium">
          Void reason
          <RequiredMark />
        </label>
        <input
          id="void-reason"
          value={voidReason}
          onChange={(e) => setVoidReason(e.target.value)}
          className="min-h-11 w-full rounded border border-[var(--color-border)] px-3 text-sm"
        />
      </ConfirmDialog>
    </div>
  );
}
