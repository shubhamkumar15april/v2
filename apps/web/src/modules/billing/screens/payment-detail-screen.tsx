"use client";

import React, { useCallback, useEffect, useState } from "react";
import { WithQueryId } from "@/shared/routing/query-id";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { OwnerStepUpFields, ownerStepUp } from "@/shared/ui/owner-step-up-fields";
import { useDemoStore } from "@/demo/demo-store";
import { formatMoneyMinor, formatDateTime, formatStatus } from "@/shared/lib/format";
import { isDemoMode } from "@/shared/config/mode";
import { cn } from "@/shared/lib/utils";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import {
  getPayment,
  refundPayment,
  refundThroughRazorpay,
  type PaymentDetail as ServerPaymentDetail,
} from "../api/ledger";
import { ProviderRefundList, RefundWayChoice } from "../components/provider-refund";
import { RequiredMark } from "@/shared/ui/required-mark";
import { majorToMinor, minorUnitStep } from "@/shared/lib/money";
import { PAYMENT_METHOD_LABELS } from "../lib/payment-methods";
import { useBranchTimeZone } from "@/shared/lib/use-branch-time-zone";
import { LoadingCard } from "@/shared/ui/loading-card";
import { Notice } from "@/shared/ui/notice";

function ServerPaymentDetailView({ id }: { id: string }) {
  const { user, authenticated, apiFetch } = useSession();
  const timeZone = useBranchTimeZone();
  const [pay, setPay] = useState<ServerPaymentDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refundRupees, setRefundRupees] = useState("500");
  const [reason, setReason] = useState("");
  const [ownerPassword, setOwnerPassword] = useState("");
  const [ownerTotp, setOwnerTotp] = useState("");
  const [byHand, setByHand] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setPay(await getPayment(apiFetch, id, { fresh: true }));
    } catch {
      // ignore
    }
  }, [apiFetch, id]);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    void getPayment(apiFetch, id)
      .then((data) => {
        if (active) {
          setPay(data);
          setLoadError(null);
        }
      })
      .catch((err) => {
        if (active) setLoadError(err instanceof ApiProblemError ? err.message : "Failed to load payment.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, id]);

  if (!pay) {
    return (
      <div className="space-y-6">
        <PageHeader title="Payment" backHref="/billing" />
        {loadError ? <Notice tone="error">{loadError}</Notice> : <LoadingCard label="payment" />}
      </div>
    );
  }

  const refundMinor = Math.max(0, majorToMinor(refundRupees, pay.currency));
  const excessOverUnalloc = Math.max(0, refundMinor - pay.unallocatedMinor);
  const paidOnline = pay.method === "razorpay";
  const throughRazorpay = pay.canRefundOnline && !byHand;
  const onItsWay = pay.refundRequests.some((request) => request.status === "pending");
  const netByInvoice = new Map<string, number>();
  for (const a of pay.allocations) {
    netByInvoice.set(a.invoiceId, (netByInvoice.get(a.invoiceId) ?? 0) + a.amountMinor);
  }
  const autoDeallocs: { invoiceId: string; amountMinor: number }[] = [];
  let rem = excessOverUnalloc;
  for (const [invoiceId, net] of netByInvoice.entries()) {
    if (rem <= 0 || net <= 0) continue;
    const take = Math.min(rem, net);
    autoDeallocs.push({ invoiceId, amountMinor: take });
    rem -= take;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={pay.memberName ? `Payment from ${pay.memberName}` : "Payment"}
        subtitle={`${formatDateTime(pay.receivedAt, timeZone)} · ${PAYMENT_METHOD_LABELS[pay.method] ?? formatStatus(pay.method)} · ${pay.disclaimer}`}
        breadcrumbs={[{ label: "Payments & invoices", href: "/billing" }, { label: "Payment" }]}
      />

      {feedback ? (
        <p
          role="status"
          className="rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-3 text-sm text-[var(--color-text-primary)]"
        >
          {feedback}
        </p>
      ) : null}

      <div className="grid items-start gap-6 @3xl:grid-cols-2">
        <Card>
          <CardTitle>Where the money is</CardTitle>
          <dl className="mt-3 space-y-2 text-sm">
            <div className="flex justify-between">
              <dt>Amount received</dt>
              <dd className="tabular-nums font-semibold">{formatMoneyMinor(pay.amountMinor, pay.currency)}</dd>
            </div>
            <div className="flex justify-between">
              <dt>Used on invoices</dt>
              <dd className="tabular-nums">{formatMoneyMinor(pay.netAllocatedMinor, pay.currency)}</dd>
            </div>
            <div className="flex justify-between">
              <dt>Refunded</dt>
              <dd className={cn("tabular-nums", pay.refundedMinor > 0 && "text-[var(--color-danger-text)]")}>
                {formatMoneyMinor(pay.refundedMinor, pay.currency)}
              </dd>
            </div>
            <div className="flex justify-between border-t border-[var(--color-border)] pt-2">
              <dt>Left as credit</dt>
              <dd className="tabular-nums font-bold text-[var(--color-success-text)]">
                {formatMoneyMinor(pay.unallocatedMinor, pay.currency)}
              </dd>
            </div>
          </dl>
        </Card>

        <Card>
          <CardTitle>Refund this payment</CardTitle>
          <div className="mt-3 empty:hidden">
            <ProviderRefundList requests={pay.refundRequests} currency={pay.currency} />
          </div>
          {user?.role !== "owner" ? (
            <p className="mt-2 text-sm text-[var(--color-text-secondary)]">Only the Owner can refund a payment.</p>
          ) : onItsWay ? (
            <div className="mt-3 space-y-3">
              <p className="text-sm text-[var(--color-text-secondary)]">
                Another refund of this payment can be made once this one is finished.
              </p>
              <Button type="button" variant="secondary" onClick={() => void refresh()}>
                Check now
              </Button>
            </div>
          ) : (
            <div className="mt-3 space-y-3">
              {pay.canRefundOnline ? (
                <RefundWayChoice byHand={byHand} onChange={setByHand} />
              ) : paidOnline ? (
                <p className="rounded-lg border border-[var(--color-warning)]/35 bg-[var(--color-warning-bg)] p-3 text-sm text-[var(--color-warning-text)]">
                  This payment came through Razorpay{pay.externalReference ? ` (${pay.externalReference})` : ""}, which
                  is not connected now. Forge records the refund but does not send the money: refund it in your Razorpay
                  account too.
                </p>
              ) : null}
              <div>
                <label htmlFor="ref-amt" className="mb-1 block text-xs font-medium">
                  Refund amount ({pay.currency})
                </label>
                <input
                  id="ref-amt"
                  type="number"
                  min="1"
                  step={minorUnitStep(pay.currency)}
                  value={refundRupees}
                  onChange={(e) => setRefundRupees(e.target.value)}
                  className="field w-full"
                />
              </div>
              <div>
                <label htmlFor="ref-reason" className="mb-1 block text-xs font-medium">
                  Reason
                  <RequiredMark />
                </label>
                <input
                  id="ref-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="field w-full"
                />
              </div>
              <OwnerStepUpFields
                idPrefix="refund"
                password={ownerPassword}
                totp={ownerTotp}
                onPasswordChange={setOwnerPassword}
                onTotpChange={setOwnerTotp}
              />
              <Button
                type="button"
                variant="dangerOutline"
                onClick={() => {
                  if (refundMinor <= 0) {
                    setFeedback("Enter a positive refund amount.");
                    return;
                  }
                  if (!reason.trim()) {
                    setFeedback("Enter a refund reason before confirming.");
                    return;
                  }
                  if (!ownerPassword) {
                    setFeedback("Enter your current Owner password to authorize the refund.");
                    return;
                  }
                  setFeedback(null);
                  setConfirmOpen(true);
                }}
              >
                Review refund
              </Button>
            </div>
          )}
        </Card>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Confirm owner refund"
        description={
          throughRazorpay
            ? `Send ${formatMoneyMinor(refundMinor, pay.currency)} back through Razorpay? This cannot be undone.`
            : `Refund ${formatMoneyMinor(refundMinor, pay.currency)} on payment ${pay.id}?`
        }
        consequence={`Consumes ${formatMoneyMinor(Math.min(refundMinor, pay.unallocatedMinor), pay.currency)} unallocated credit and de-allocates ${formatMoneyMinor(excessOverUnalloc, pay.currency)} from linked invoice(s).`}
        confirmLabel={`Refund ${formatMoneyMinor(refundMinor, pay.currency)}`}
        onConfirm={async () => {
          try {
            const input = {
              amountMinor: refundMinor,
              reason: reason.trim(),
              deallocations: autoDeallocs,
              ...ownerStepUp(ownerPassword, ownerTotp),
            };
            let done = "Refund and negative allocation rows recorded.";
            if (throughRazorpay) {
              const { status, failureReason } = await refundThroughRazorpay(apiFetch, pay.id, input);
              if (status === "processed") done = "Razorpay sent the money back, and the refund is recorded.";
              else if (status === "pending")
                done = "Razorpay has the refund. It is recorded once the money has gone back.";
              else done = failureReason ?? "Razorpay refused the refund.";
            } else {
              await refundPayment(apiFetch, pay.id, input);
            }
            setOwnerPassword("");
            setOwnerTotp("");
            setConfirmOpen(false);
            setFeedback(done);
            await refresh();
          } catch (err) {
            setConfirmOpen(false);
            setFeedback(err instanceof ApiProblemError ? err.message : "Refund rejected.");
          }
        }}
      />
    </div>
  );
}

function DemoPaymentDetailView({ id }: { id: string }) {
  const { state, getPaymentAllocatedMinor, getPaymentRefundedMinor, getPaymentUnallocatedMinor, refundPayment } =
    useDemoStore();

  const pay = state.payments.find((p) => p.id === id);
  const [refundRupees, setRefundRupees] = useState("500");
  const [reason, setReason] = useState("");
  const [byHand, setByHand] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  if (!pay) {
    return <PageHeader title="Payment not found" backHref="/billing" />;
  }

  const member = state.members.find((m) => m.id === pay.memberId);
  const netAlloc = getPaymentAllocatedMinor(pay.id);
  const refunded = getPaymentRefundedMinor(pay.id);
  const unalloc = getPaymentUnallocatedMinor(pay.id);
  const refundMinor = Math.max(0, majorToMinor(refundRupees, pay.currency));
  const excessOverUnalloc = Math.max(0, refundMinor - unalloc);
  const throughRazorpay = pay.method === "razorpay" && !byHand;

  const paymentAllocs = state.allocations.filter((a) => a.paymentId === pay.id);
  const netByInvoice = new Map<string, number>();
  for (const a of paymentAllocs) {
    netByInvoice.set(a.invoiceId, (netByInvoice.get(a.invoiceId) ?? 0) + a.amountMinor);
  }

  const autoDeallocs: { invoiceId: string; amountMinor: number }[] = [];
  let rem = excessOverUnalloc;
  for (const [invoiceId, net] of netByInvoice.entries()) {
    if (rem <= 0 || net <= 0) continue;
    const take = Math.min(rem, net);
    autoDeallocs.push({ invoiceId, amountMinor: take });
    rem -= take;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={member ? `Payment from ${member.firstName} ${member.lastName}` : "Payment"}
        subtitle={`${formatDateTime(pay.receivedAt)} · ${PAYMENT_METHOD_LABELS[pay.method] ?? formatStatus(pay.method)} · Demo payment, not verified by a bank`}
        breadcrumbs={[{ label: "Payments & invoices", href: "/billing" }, { label: "Payment" }]}
      />

      {feedback ? (
        <p
          role="status"
          className="rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-3 text-sm text-[var(--color-text-primary)]"
        >
          {feedback}
        </p>
      ) : null}

      <div className="grid items-start gap-6 @3xl:grid-cols-2">
        <Card>
          <CardTitle>Where the money is</CardTitle>
          <dl className="mt-3 space-y-2 text-sm">
            <div className="flex justify-between">
              <dt>Amount received</dt>
              <dd className="tabular-nums font-semibold">{formatMoneyMinor(pay.amountMinor, pay.currency)}</dd>
            </div>
            <div className="flex justify-between">
              <dt>Used on invoices</dt>
              <dd className="tabular-nums">{formatMoneyMinor(netAlloc, pay.currency)}</dd>
            </div>
            <div className="flex justify-between">
              <dt>Refunded</dt>
              <dd className={cn("tabular-nums", refunded > 0 && "text-[var(--color-danger-text)]")}>
                {formatMoneyMinor(refunded, pay.currency)}
              </dd>
            </div>
            <div className="flex justify-between border-t border-[var(--color-border)] pt-2">
              <dt>Left as credit</dt>
              <dd className="tabular-nums font-bold text-[var(--color-success-text)]">
                {formatMoneyMinor(unalloc, pay.currency)}
              </dd>
            </div>
          </dl>
        </Card>

        <Card>
          <CardTitle>Refund this payment</CardTitle>
          {state.activeRole !== "owner" ? (
            <p className="mt-2 text-sm text-[var(--color-text-secondary)]">Only the Owner can refund a payment.</p>
          ) : (
            <div className="mt-3 space-y-3">
              {pay.method === "razorpay" ? <RefundWayChoice byHand={byHand} onChange={setByHand} /> : null}
              <div>
                <label htmlFor="ref-amt" className="mb-1 block text-xs font-medium">
                  Refund amount ({pay.currency})
                </label>
                <input
                  id="ref-amt"
                  type="number"
                  min="1"
                  step={minorUnitStep(pay.currency)}
                  value={refundRupees}
                  onChange={(e) => setRefundRupees(e.target.value)}
                  className="field w-full"
                />
              </div>
              <div>
                <label htmlFor="ref-reason" className="mb-1 block text-xs font-medium">
                  Reason
                  <RequiredMark />
                </label>
                <input
                  id="ref-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="field w-full"
                />
              </div>
              <Button
                type="button"
                variant="dangerOutline"
                onClick={() => {
                  if (refundMinor <= 0) {
                    setFeedback("Enter a positive refund amount.");
                    return;
                  }
                  if (!reason.trim()) {
                    setFeedback("Enter a refund reason before confirming.");
                    return;
                  }
                  setFeedback(null);
                  setConfirmOpen(true);
                }}
              >
                Review refund
              </Button>
            </div>
          )}
        </Card>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Confirm owner refund"
        description={`Refund ${formatMoneyMinor(refundMinor, pay.currency)} on payment ${pay.id}?`}
        consequence={`Consumes ${formatMoneyMinor(Math.min(refundMinor, unalloc), pay.currency)} unallocated credit and de-allocates ${formatMoneyMinor(excessOverUnalloc, pay.currency)} from linked invoice(s).`}
        confirmLabel={`Refund ${formatMoneyMinor(refundMinor, pay.currency)}`}
        onConfirm={() => {
          const res = refundPayment({
            paymentId: pay.id,
            amountMinor: refundMinor,
            reason,
            deallocations: autoDeallocs,
          });
          const done = throughRazorpay
            ? "Demo: Razorpay would send the money back. The refund is recorded."
            : "Refund and negative allocation rows recorded.";
          setFeedback(res.ok ? done : (res.error ?? "Refund rejected."));
          setConfirmOpen(false);
        }}
      />
    </div>
  );
}

export default function PaymentDetailScreen() {
  return (
    <WithQueryId>
      {(id) => (isDemoMode() ? <DemoPaymentDetailView id={id} /> : <ServerPaymentDetailView id={id} />)}
    </WithQueryId>
  );
}
