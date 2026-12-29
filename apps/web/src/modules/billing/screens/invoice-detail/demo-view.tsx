"use client";

import { useCan } from "@/shared/auth/access";
import React, { useState } from "react";
import Link from "next/link";
import { CreditCard, Printer } from "lucide-react";
import { printDocument } from "@/shared/lib/print-document";
import { PageHeader } from "@/shared/layout/page-header";
import { Button } from "@/shared/ui/button";
import { StatusBadge, invoicePaymentStatus } from "@/shared/ui/status-badge";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { useDemoStore } from "@/demo/demo-store";
import type { DemoState } from "@/demo/types";
import { formatMoneyMinor, formatDate } from "@/shared/lib/format";
import { RequiredMark } from "@/shared/ui/required-mark";
import { Toast } from "@/shared/ui/toast";
import { Notice } from "@/shared/ui/notice";
import { InvoiceDocument, InvoicePaymentForm, isCollectable, type InvoiceDocumentData } from "./shared";

export function DemoInvoiceDetailView({ id }: { id: string }) {
  const { state, getInvoiceAllocatedMinor, getInvoiceOutstandingMinor, voidInvoice, recordPayment } = useDemoStore();
  const can = useCan();
  const [voidOpen, setVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState("");
  const [payOpen, setPayOpen] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const inv = state.invoices.find((i) => i.id === id);
  if (!inv) {
    return <PageHeader title="Invoice not found" backHref="/billing" />;
  }

  const member = state.members.find((m) => m.id === inv.memberId);
  const allocated = getInvoiceAllocatedMinor(inv.id);
  const outstanding = getInvoiceOutstandingMinor(inv.id);
  const document: InvoiceDocumentData = {
    number: inv.number,
    status: inv.status,
    issueDate: inv.issueDate,
    dueDate: inv.dueDate,
    currency: inv.currency,
    memberName: member ? `${member.firstName} ${member.lastName}` : null,
    memberCode: member?.memberCode ?? null,
    issuedAs: inv.issuedAs,
    lines: inv.lines,
    discount: inv.discount ?? null,
    totalMinor: inv.totalMinor,
    allocatedMinor: allocated,
    outstandingMinor: outstanding,
    voidReason: inv.voidReason,
    payments: demoInvoicePayments(state, inv.id),
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={inv.number}
        subtitle={`${member ? `${member.firstName} ${member.lastName}` : inv.memberId} · Issued ${formatDate(inv.issueDate, state.branch.timeZone)} · Due ${formatDate(inv.dueDate, state.branch.timeZone)}`}
        breadcrumbs={[{ label: "Payments & invoices", href: "/billing" }, { label: inv.number }]}
        status={
          <StatusBadge
            {...invoicePaymentStatus(inv.status, outstanding, { on: inv.dueDate, today: state.todayGymDay })}
          />
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="secondary" onClick={() => printDocument(`Invoice ${inv.number}`)}>
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Print or save PDF</span>
            </Button>
            {isCollectable(document) ? (
              <Button type="button" size="sm" onClick={() => setPayOpen((v) => !v)}>
                <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Pay now</span>
              </Button>
            ) : null}
            {member ? (
              <Button asChild size="sm" variant="secondary">
                <Link href={`/members/view?id=${member.id}`}>Member profile</Link>
              </Button>
            ) : null}
            {can("invoices.void") && inv.status !== "void" ? (
              <Button type="button" size="sm" variant="dangerOutline" onClick={() => setVoidOpen(true)}>
                Void invoice
              </Button>
            ) : null}
          </div>
        }
      />

      <Notice tone="error">{problem}</Notice>
      <Toast onClose={() => setFeedback(null)}>{feedback}</Toast>

      {payOpen && isCollectable(document) ? (
        <InvoicePaymentForm
          idPrefix="demo-inv-pay"
          invoiceNumber={inv.number}
          currency={inv.currency}
          outstandingMinor={outstanding}
          online={{
            invoices: [{ id: inv.id, number: inv.number, outstandingMinor: outstanding }],
            onPaid: () => {
              setPayOpen(false);
              setFeedback("Payment recorded. The invoice below is updated.");
            },
          }}
          onCancel={() => setPayOpen(false)}
          onSubmit={({ amountMinor, method, externalReference }) => {
            const res = recordPayment({ memberId: inv.memberId, amountMinor, method, externalReference });
            if (!res.ok) return res.error ?? "Payment failed.";
            setPayOpen(false);
            setFeedback("Payment recorded. The invoice below is updated.");
            return null;
          }}
        />
      ) : null}

      <InvoiceDocument invoice={document} />

      <ConfirmDialog
        open={voidOpen}
        onOpenChange={setVoidOpen}
        title={`Void ${inv.number}`}
        description="Voiding is allowed only when net allocations equal zero."
        consequence={`Invoice total ${formatMoneyMinor(inv.totalMinor, inv.currency)} will be voided.`}
        confirmLabel={`Void ${inv.number}`}
        onConfirm={() => {
          const res = voidInvoice(inv.id, voidReason);
          setFeedback(res.ok ? "Invoice voided." : null);
          setProblem(res.ok ? null : (res.error ?? "Void rejected."));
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
          className="field w-full"
        />
      </ConfirmDialog>
    </div>
  );
}

/** The demo equivalent of GET /invoices/{id} `payments`: net allocations per payment, oldest first. */
export function demoInvoicePayments(
  state: Pick<DemoState, "payments" | "allocations">,
  invoiceId: string,
): InvoiceDocumentData["payments"] {
  const byPayment = new Map<string, number>();
  for (const allocation of state.allocations) {
    if (allocation.invoiceId !== invoiceId) continue;
    byPayment.set(allocation.paymentId, (byPayment.get(allocation.paymentId) ?? 0) + allocation.amountMinor);
  }
  return state.payments
    .filter((payment) => byPayment.has(payment.id))
    .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt) || a.id.localeCompare(b.id))
    .map((payment) => ({
      paymentId: payment.id,
      receivedAt: payment.receivedAt,
      method: payment.method,
      externalReference: payment.externalReference,
      allocatedMinor: byPayment.get(payment.id) ?? 0,
    }));
}
