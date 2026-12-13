"use client";

import React, { use, useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { useDemoStore } from "@/demo/demo-store";
import { formatMoneyMinor } from "@/shared/lib/format";
import { isDemoMode } from "@/shared/config/mode";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";

interface ServerPaymentDetail {
  id: string;
  memberId: string;
  amountMinor: number;
  netAllocatedMinor: number;
  refundedMinor: number;
  unallocatedMinor: number;
  currency: string;
  method: string;
  disclaimer: string;
  allocations: { id: string; invoiceId: string; amountMinor: number }[];
}

function ServerPaymentDetailView({ id }: { id: string }) {
  const { user, authenticated, apiFetch } = useSession();
  const [pay, setPay] = useState<ServerPaymentDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refundRupees, setRefundRupees] = useState("500");
  const [reason, setReason] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const { data } = await apiFetch<ServerPaymentDetail>(`/api/v1/payments/${id}`);
      setPay(data);
    } catch {
      // ignore
    }
  }, [apiFetch, id]);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    void apiFetch<ServerPaymentDetail>(`/api/v1/payments/${id}`)
      .then(({ data }) => {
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
      <div className="space-y-4">
        <PageHeader title="Payment" backHref="/billing" backLabel="Billing" />
        {loadError ? (
          <p role="alert" className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]">
            {loadError}
          </p>
        ) : (
          <Card>
            <p className="text-sm text-[var(--color-text-secondary)]">Loading payment...</p>
          </Card>
        )}
      </div>
    );
  }

  const refundMinor = Math.max(0, Math.round(Number(refundRupees || "0") * 100));
  const excessOverUnalloc = Math.max(0, refundMinor - pay.unallocatedMinor);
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
        title={`Payment ${pay.id.slice(0, 14)}...`}
        subtitle={pay.disclaimer}
        backHref="/billing"
        backLabel="Billing"
      />

      {feedback ? (
        <p role="status" className="rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-3 text-sm text-[var(--color-text-primary)]">
          {feedback}
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardTitle>Ledger summary (append-only)</CardTitle>
          <dl className="mt-3 space-y-2 text-sm">
            <div className="flex justify-between">
              <dt>Original amount</dt>
              <dd className="tabular-nums font-semibold">{formatMoneyMinor(pay.amountMinor, pay.currency)}</dd>
            </div>
            <div className="flex justify-between">
              <dt>Net allocated</dt>
              <dd className="tabular-nums">{formatMoneyMinor(pay.netAllocatedMinor, pay.currency)}</dd>
            </div>
            <div className="flex justify-between">
              <dt>Refunded</dt>
              <dd className="tabular-nums text-[var(--color-danger-text)]">{formatMoneyMinor(pay.refundedMinor, pay.currency)}</dd>
            </div>
            <div className="flex justify-between border-t border-[var(--color-border)] pt-2">
              <dt>Unallocated credit</dt>
              <dd className="tabular-nums font-bold text-[var(--color-success-text)]">{formatMoneyMinor(pay.unallocatedMinor, pay.currency)}</dd>
            </div>
          </dl>
        </Card>

        <Card>
          <CardTitle>Owner refund</CardTitle>
          {user?.role !== "owner" ? (
            <p className="mt-2 text-sm text-[var(--color-danger-text)]">Only Owner accounts can create refunds.</p>
          ) : (
            <div className="mt-3 space-y-3">
              <div>
                <label htmlFor="ref-amt" className="mb-1 block text-xs font-medium">
                  Refund amount ({pay.currency})
                </label>
                <input
                  id="ref-amt"
                  type="number"
                  min="1"
                  step="0.01"
                  value={refundRupees}
                  onChange={(e) => setRefundRupees(e.target.value)}
                  className="min-h-11 w-full rounded border border-[var(--color-border)] px-3 text-sm"
                />
              </div>
              <div>
                <label htmlFor="ref-reason" className="mb-1 block text-xs font-medium">
                  Reason (required)
                </label>
                <input
                  id="ref-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="min-h-11 w-full rounded border border-[var(--color-border)] px-3 text-sm"
                />
              </div>
              <Button
                type="button"
                variant="danger"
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
        title="Confirm Owner refund"
        description={`Refund ${formatMoneyMinor(refundMinor, pay.currency)} on payment ${pay.id}?`}
        consequence={`Consumes ${formatMoneyMinor(Math.min(refundMinor, pay.unallocatedMinor), pay.currency)} unallocated credit and de-allocates ${formatMoneyMinor(excessOverUnalloc, pay.currency)} from linked invoice(s).`}
        confirmLabel={`Refund ${formatMoneyMinor(refundMinor, pay.currency)}`}
        onConfirm={async () => {
          try {
            await apiFetch(`/api/v1/payments/${pay.id}/refunds`, {
              method: "POST",
              idempotencyKey: crypto.randomUUID(),
              body: {
                amountMinor: refundMinor,
                reason: reason.trim(),
                deallocations: autoDeallocs,
              },
            });
            setConfirmOpen(false);
            setFeedback("Refund and negative allocation rows recorded.");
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
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  if (!pay) {
    return <PageHeader title="Payment not found" backHref="/billing" backLabel="Billing" />;
  }

  const member = state.members.find((m) => m.id === pay.memberId);
  const netAlloc = getPaymentAllocatedMinor(pay.id);
  const refunded = getPaymentRefundedMinor(pay.id);
  const unalloc = getPaymentUnallocatedMinor(pay.id);
  const refundMinor = Math.max(0, Math.round(Number(refundRupees || "0") * 100));
  const excessOverUnalloc = Math.max(0, refundMinor - unalloc);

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
        title={`Payment ${pay.id}`}
        subtitle={`${member ? `${member.firstName} ${member.lastName}` : pay.memberId} · Demo payment — not verified by a bank`}
        backHref="/billing"
        backLabel="Billing"
      />

      {feedback ? (
        <p role="status" className="rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-3 text-sm text-[var(--color-text-primary)]">
          {feedback}
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardTitle>Ledger summary (append-only)</CardTitle>
          <dl className="mt-3 space-y-2 text-sm">
            <div className="flex justify-between">
              <dt>Original amount</dt>
              <dd className="tabular-nums font-semibold">{formatMoneyMinor(pay.amountMinor, pay.currency)}</dd>
            </div>
            <div className="flex justify-between">
              <dt>Net allocated</dt>
              <dd className="tabular-nums">{formatMoneyMinor(netAlloc, pay.currency)}</dd>
            </div>
            <div className="flex justify-between">
              <dt>Refunded</dt>
              <dd className="tabular-nums text-[var(--color-danger-text)]">{formatMoneyMinor(refunded, pay.currency)}</dd>
            </div>
            <div className="flex justify-between border-t border-[var(--color-border)] pt-2">
              <dt>Unallocated credit</dt>
              <dd className="tabular-nums font-bold text-[var(--color-success-text)]">{formatMoneyMinor(unalloc, pay.currency)}</dd>
            </div>
          </dl>
        </Card>

        <Card>
          <CardTitle>Owner refund</CardTitle>
          {state.activeRole !== "owner" ? (
            <p className="mt-2 text-sm text-[var(--color-danger-text)]">Only Owner accounts can create refunds.</p>
          ) : (
            <div className="mt-3 space-y-3">
              <div>
                <label htmlFor="ref-amt" className="mb-1 block text-xs font-medium">
                  Refund amount ({pay.currency})
                </label>
                <input
                  id="ref-amt"
                  type="number"
                  min="1"
                  step="0.01"
                  value={refundRupees}
                  onChange={(e) => setRefundRupees(e.target.value)}
                  className="min-h-11 w-full rounded border border-[var(--color-border)] px-3 text-sm"
                />
              </div>
              <div>
                <label htmlFor="ref-reason" className="mb-1 block text-xs font-medium">
                  Reason (required)
                </label>
                <input
                  id="ref-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="min-h-11 w-full rounded border border-[var(--color-border)] px-3 text-sm"
                />
              </div>
              <Button
                type="button"
                variant="danger"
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
        title="Confirm Owner refund"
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
          setFeedback(res.ok ? "Refund and negative allocation rows recorded." : res.error ?? "Refund rejected.");
          setConfirmOpen(false);
        }}
      />
    </div>
  );
}

export default function PaymentDetailScreen({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return isDemoMode() ? <DemoPaymentDetailView id={id} /> : <ServerPaymentDetailView id={id} />;
}
