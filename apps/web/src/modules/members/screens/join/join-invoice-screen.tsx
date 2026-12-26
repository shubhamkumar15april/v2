"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { EmptyState } from "@/shared/ui/empty-state";
import { SummaryCard } from "@/shared/ui/summary-card";
import { StatusBadge, invoicePaymentStatus } from "@/shared/ui/status-badge";
import {
  getInvoice,
  getPayment,
  PaidInvoiceReceiptCard,
  type GeneratedInvoiceDocument,
  type GeneratedInvoiceLine,
} from "@/modules/billing";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/shared/config/mode";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { formatDate, formatMoneyMinor } from "@/shared/lib/format";
import { JoinAlert, JoinFrame, JoinLoading, JoinSuspense, joinHref, useJoinMember, useJoinParams } from "./join-flow";

/** The invoice as this step shows it, from either store. */
export interface JoinInvoice {
  id: string;
  number: string;
  status: string;
  issueDate: string;
  dueDate: string;
  totalMinor: number;
  allocatedMinor: number;
  outstandingMinor: number;
  currency: string;
  lines: GeneratedInvoiceLine[];
}

interface JoinPayment {
  id: string;
  amountMinor: number;
  netAllocatedMinor: number;
  unallocatedMinor: number;
  currency: string;
  method: string;
  reference: string | null;
  receivedAt: string;
}

function JoinInvoiceContent() {
  const router = useRouter();
  const params = useJoinParams();
  const demo = isDemoMode();
  const { authenticated, apiFetch, branchId, branchName } = useSession();
  const {
    state: demoState,
    getInvoiceAllocatedMinor,
    getInvoiceOutstandingMinor,
    getPaymentAllocatedMinor,
    getPaymentUnallocatedMinor,
  } = useDemoStore();
  const { member } = useJoinMember(params.memberId);
  const [server, setServer] = useState<{
    key: string;
    invoice: JoinInvoice | null;
    payment: JoinPayment | null;
    error: string | null;
  } | null>(null);
  const key = `${params.invoiceId}:${params.paymentId}`;

  useEffect(() => {
    if (demo || !authenticated || !params.invoiceId) return;
    let active = true;
    Promise.all([
      getInvoice(apiFetch, params.invoiceId),
      params.paymentId ? getPayment(apiFetch, params.paymentId) : Promise.resolve(null),
    ])
      .then(([inv, pay]) => {
        if (!active) return;
        setServer({
          key,
          error: null,
          invoice: {
            id: inv.id,
            number: inv.number,
            status: inv.status,
            issueDate: inv.issueDate,
            dueDate: inv.dueDate,
            totalMinor: inv.totalMinor,
            allocatedMinor: inv.allocatedMinor,
            outstandingMinor: inv.outstandingMinor,
            currency: inv.currency,
            lines: inv.lines.map((l) => ({
              id: l.id,
              description: l.description,
              quantity: l.quantity,
              amountMinor: l.amountMinor,
            })),
          },
          payment: pay
            ? {
                id: pay.id,
                amountMinor: pay.amountMinor,
                netAllocatedMinor: pay.netAllocatedMinor,
                unallocatedMinor: pay.unallocatedMinor,
                currency: pay.currency,
                method: pay.method,
                reference: pay.externalReference,
                receivedAt: pay.receivedAt,
              }
            : null,
        });
      })
      .catch((err: unknown) => {
        if (active)
          setServer({
            key,
            invoice: null,
            payment: null,
            error: err instanceof ApiProblemError ? err.message : "Could not load the invoice.",
          });
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, branchId, demo, key, params.invoiceId, params.paymentId]);

  const demoData = useMemo(() => {
    if (!demo) return null;
    const inv = demoState.invoices.find((i) => i.id === params.invoiceId) ?? null;
    const pay = demoState.payments.find((p) => p.id === params.paymentId) ?? null;
    return {
      invoice: inv
        ? {
            id: inv.id,
            number: inv.number,
            status: inv.status,
            issueDate: inv.issueDate,
            dueDate: inv.dueDate,
            totalMinor: inv.totalMinor,
            allocatedMinor: getInvoiceAllocatedMinor(inv.id),
            outstandingMinor: getInvoiceOutstandingMinor(inv.id),
            currency: inv.currency,
            lines: inv.lines.map((l) => ({
              id: l.id,
              description: l.description,
              quantity: l.quantity,
              amountMinor: l.amountMinor,
            })),
          }
        : null,
      payment: pay
        ? {
            id: pay.id,
            amountMinor: pay.amountMinor,
            netAllocatedMinor: getPaymentAllocatedMinor(pay.id),
            unallocatedMinor: getPaymentUnallocatedMinor(pay.id),
            currency: pay.currency,
            method: pay.method,
            reference: pay.externalReference,
            receivedAt: pay.receivedAt,
          }
        : null,
      error: inv ? null : "Invoice not found.",
    };
  }, [
    demo,
    demoState.invoices,
    demoState.payments,
    getInvoiceAllocatedMinor,
    getInvoiceOutstandingMinor,
    getPaymentAllocatedMinor,
    getPaymentUnallocatedMinor,
    params.invoiceId,
    params.paymentId,
  ]);

  const current = demo ? demoData : server?.key === key ? server : null;
  const invoice = current?.invoice ?? null;
  const payment = current?.payment ?? null;
  const nextHref = joinHref(params.membershipId ? "message" : "account", params);
  const badge = invoice ? invoicePaymentStatus(invoice.status, invoice.outstandingMinor) : null;

  if (!params.invoiceId) {
    return (
      <JoinFrame step="invoice" params={params} title="Invoice">
        <EmptyState
          title="No invoice in this flow"
          description="Invoices are created when a plan is saved."
          action={
            <Button asChild size="sm">
              <Link href="/members/new">Enroll and pay</Link>
            </Button>
          }
        />
      </JoinFrame>
    );
  }

  const doc: GeneratedInvoiceDocument | null =
    invoice && payment
      ? {
          invoiceId: invoice.id,
          invoiceNumber: invoice.number,
          invoiceStatus: invoice.status,
          issueDate: invoice.issueDate,
          dueDate: invoice.dueDate,
          totalMinor: invoice.totalMinor,
          allocatedMinor: invoice.allocatedMinor,
          outstandingMinor: invoice.outstandingMinor,
          lines: invoice.lines,
          receiptNumber: `RCPT-${payment.id.slice(-6).toUpperCase()}`,
          paymentId: payment.id,
          branchName: demo ? demoState.branch.name : branchName || "Forge Branch",
          memberId: params.memberId,
          memberName: member?.displayName ?? "Member",
          memberCode: member?.memberCode ?? "",
          amountPaidMinor: payment.amountMinor,
          netAllocatedMinor: payment.netAllocatedMinor,
          unallocatedMinor: payment.unallocatedMinor,
          currency: payment.currency,
          method: payment.method,
          reference: payment.reference,
          issuedAt: payment.receivedAt,
        }
      : null;

  return (
    <JoinFrame
      step="invoice"
      params={params}
      title={invoice ? `Invoice ${invoice.number}` : "Invoice"}
      member={member}
      status={badge ? <StatusBadge tone={badge.tone} label={badge.label} /> : null}
    >
      {current?.error ? <JoinAlert>{current.error}</JoinAlert> : null}
      {!current ? (
        <JoinLoading label="Loading invoice..." />
      ) : invoice ? (
        <>
          <div className="no-print grid gap-3 @xl:grid-cols-3">
            <SummaryCard label="Invoice total" value={formatMoneyMinor(invoice.totalMinor, invoice.currency)} />
            <SummaryCard
              label="Paid"
              value={formatMoneyMinor(invoice.allocatedMinor, invoice.currency)}
              tone={invoice.allocatedMinor > 0 ? "success" : "neutral"}
            />
            <SummaryCard
              label="Due"
              value={formatMoneyMinor(invoice.outstandingMinor, invoice.currency)}
              hint={invoice.outstandingMinor > 0 ? `Due by ${formatDate(invoice.dueDate)}` : "Nothing left to pay"}
              tone={invoice.outstandingMinor > 0 ? "danger" : "success"}
            />
          </div>

          {doc ? (
            <PaidInvoiceReceiptCard doc={doc} />
          ) : (
            <Card className="space-y-4">
              <CardTitle>Invoice lines</CardTitle>
              <ul className="space-y-2 text-sm">
                {invoice.lines.map((line) => (
                  <li
                    key={line.id}
                    className="flex items-center justify-between gap-3 border-b border-[var(--color-border)] pb-2"
                  >
                    <span>
                      {line.description}
                      {line.quantity > 1 ? ` × ${line.quantity}` : ""}
                    </span>
                    <span className="font-medium tabular-nums">
                      {formatMoneyMinor(line.amountMinor, invoice.currency)}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-[var(--color-text-secondary)]">
                No payment was recorded in this flow. The invoice stays under dues until it is paid.
              </p>
            </Card>
          )}

          <div className="no-print flex flex-wrap items-center justify-between gap-2">
            <Button asChild variant="secondary">
              {invoice.outstandingMinor > 0 ? (
                <Link href={joinHref("payment", { ...params, paymentId: "" })}>Collect payment</Link>
              ) : (
                <Link href={`/members/view?id=${encodeURIComponent(params.memberId)}`}>
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  <span>Back to profile</span>
                </Link>
              )}
            </Button>
            <Button type="button" onClick={() => router.push(nextHref)}>
              <span>{params.membershipId ? "Send welcome message" : "Account history"}</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </>
      ) : null}
    </JoinFrame>
  );
}

/** /enroll/invoice?invoiceId=…[&paymentId=…]: step 4, the invoice with its payment status and the receipt. */
export default function JoinInvoiceScreen() {
  return (
    <JoinSuspense>
      <JoinInvoiceContent />
    </JoinSuspense>
  );
}
