"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { RequiredMark } from "@/shared/ui/required-mark";
import { EmptyState } from "@/shared/ui/empty-state";
import { StatusBadge, invoicePaymentStatus } from "@/shared/ui/status-badge";
import { listInvoices, recordPayment as recordServerPayment } from "@/modules/billing";
import { useDemoStore } from "@/demo/demo-store";
import type { DemoPayment } from "@/demo/types";
import { isDemoMode } from "@/shared/config/mode";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { formatDate, formatMoneyMinor } from "@/shared/lib/format";
import type { MemberOpenInvoice } from "../../components/panels/types";
import {
  JoinAlert,
  JoinFrame,
  JoinLoading,
  JoinSuspense,
  joinHref,
  joinInputClass,
  joinLabelClass,
  toMajor,
  useJoinMember,
  useJoinParams,
} from "./join-flow";

function JoinPaymentContent() {
  const router = useRouter();
  const params = useJoinParams();
  const demo = isDemoMode();
  const { authenticated, apiFetch, branchId } = useSession();
  const { state: demoState, recordPayment, getInvoiceOutstandingMinor } = useDemoStore();
  const { member, error: memberError } = useJoinMember(params.memberId);

  const [serverInvoices, setServerInvoices] = useState<{ memberId: string; items: MemberOpenInvoice[] } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [amount, setAmount] = useState<string | null>(null);
  const [method, setMethod] = useState<DemoPayment["method"]>("upi_manual");
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (demo || !authenticated || !params.memberId) return;
    let active = true;
    listInvoices(apiFetch, { memberId: params.memberId, status: "outstanding", limit: 20 })
      .then((page) => {
        if (active) setServerInvoices({ memberId: params.memberId, items: page.items });
      })
      .catch((err: unknown) => {
        if (active) setLoadError(err instanceof ApiProblemError ? err.message : "Could not load open invoices.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, branchId, demo, params.memberId]);

  const demoInvoices = useMemo<MemberOpenInvoice[]>(() => {
    if (!demo || !params.memberId) return [];
    return demoState.invoices
      .filter((i) => i.memberId === params.memberId && i.status !== "void")
      .map((i) => ({
        id: i.id,
        number: i.number,
        dueDate: i.dueDate,
        status: i.status,
        totalMinor: i.totalMinor,
        outstandingMinor: getInvoiceOutstandingMinor(i.id),
        currency: i.currency,
      }))
      .filter((i) => i.outstandingMinor > 0)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }, [demo, demoState.invoices, getInvoiceOutstandingMinor, params.memberId]);

  const loaded = demo || serverInvoices?.memberId === params.memberId || loadError != null;
  const openInvoices = demo ? demoInvoices : serverInvoices?.memberId === params.memberId ? serverInvoices.items : [];
  // The enrollment's own invoice first; otherwise the oldest open one (collecting dues for an existing member).
  const target = openInvoices.find((i) => i.id === params.invoiceId) ?? openInvoices[0] ?? null;
  const currency = target?.currency ?? member?.currency ?? "INR";
  const totalDueMinor = openInvoices.reduce((sum, i) => sum + i.outstandingMinor, 0);
  const amountValue = amount ?? (target ? toMajor(target.outstandingMinor) : "");
  const amountMinor = Math.round(Number(amountValue || "0") * 100);
  const afterHref = (paymentId: string) =>
    joinHref(params.invoiceId || target ? "invoice" : "account", {
      ...params,
      invoiceId: params.invoiceId || target?.id || "",
      paymentId,
    });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
      setError("Enter a positive payment amount.");
      return;
    }
    setBusy(true);
    try {
      let paymentId: string;
      if (demo) {
        // The demo allocates oldest-due first, like the server does without explicit allocations.
        const res = recordPayment({
          memberId: params.memberId,
          amountMinor,
          method,
          externalReference: reference.trim() || null,
        });
        if (!res.ok || !res.data) {
          setError(res.error ?? "Failed to record payment.");
          return;
        }
        paymentId = res.data.id;
      } else {
        const allocations =
          target && target.outstandingMinor > 0
            ? [{ invoiceId: target.id, amountMinor: Math.min(amountMinor, target.outstandingMinor) }]
            : undefined;
        const data = await recordServerPayment(apiFetch, {
          memberId: params.memberId,
          amountMinor,
          currency,
          method,
          externalReference: reference.trim() || null,
          ...(allocations ? { allocations } : {}),
        });
        paymentId = data.payment.id;
      }
      router.push(afterHref(paymentId));
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Payment collection failed.");
    } finally {
      setBusy(false);
    }
  };

  if (!params.memberId) {
    return (
      <JoinFrame step="payment" params={params} title="Collect payment">
        <EmptyState
          title="No member selected"
          description="Start from the first step to choose who is paying."
          action={
            <Button asChild size="sm">
              <Link href="/members">Choose member</Link>
            </Button>
          }
        />
      </JoinFrame>
    );
  }

  const backHref = `/members/view?id=${encodeURIComponent(params.memberId)}`;
  const payLaterHref = params.invoiceId ? joinHref("invoice", params) : joinHref("account", params);
  const badge = target ? invoicePaymentStatus(target.status, target.outstandingMinor) : null;

  return (
    <JoinFrame
      step="payment"
      params={params}
      title="Collect payment"
      member={member}
      status={badge ? <StatusBadge tone={badge.tone} label={badge.label} /> : null}
    >
      {memberError ? <JoinAlert>{memberError}</JoinAlert> : null}
      {loadError ? <JoinAlert>{loadError}</JoinAlert> : null}
      {error ? <JoinAlert>{error}</JoinAlert> : null}

      {!loaded ? (
        <JoinLoading label="Loading open invoices..." />
      ) : !target ? (
        <EmptyState
          title="Nothing to collect"
          description="This member has no open invoice."
          action={
            <Button asChild size="sm">
              <Link href={payLaterHref}>
                <span>{params.invoiceId ? "Open invoice" : "Account history"}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </Button>
          }
        />
      ) : (
        <form onSubmit={handleSubmit} className="grid gap-5 xl:grid-cols-12">
          <Card className="space-y-4 xl:col-span-8">
            <CardTitle id="join-pay-heading">Collect payment</CardTitle>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label htmlFor="join-pay-amount" className={joinLabelClass}>
                  Amount received ({currency})
                  <RequiredMark />
                </label>
                <input
                  id="join-pay-amount"
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={amountValue}
                  onChange={(e) => setAmount(e.target.value)}
                  className={`${joinInputClass} tabular-nums`}
                />
              </div>
              <div>
                <label htmlFor="join-pay-method" className={joinLabelClass}>
                  Payment method
                </label>
                <select
                  id="join-pay-method"
                  value={method}
                  onChange={(e) => setMethod(e.target.value as DemoPayment["method"])}
                  className={joinInputClass}
                >
                  <option value="upi_manual">UPI</option>
                  <option value="cash">Cash</option>
                  <option value="card_manual">Card (POS)</option>
                  <option value="bank_transfer">Bank transfer</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div>
                <label htmlFor="join-pay-ref" className={joinLabelClass}>
                  Reference (UTR / slip)
                </label>
                <input
                  id="join-pay-ref"
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  className={joinInputClass}
                />
              </div>
            </div>
            <p className="text-xs text-[var(--color-text-secondary)]">
              A smaller amount leaves the invoice partly paid; the rest stays under dues.
            </p>
          </Card>

          <Card className="space-y-3 self-start xl:col-span-4">
            <CardTitle className="text-sm">Open invoices</CardTitle>
            <ul className="space-y-2 text-xs">
              {openInvoices.slice(0, 5).map((inv) => (
                <li
                  key={inv.id}
                  className="flex items-center justify-between gap-3 border-b border-[var(--color-border)] pb-2"
                >
                  <span className={inv.id === target.id ? "font-semibold text-[var(--color-text-primary)]" : ""}>
                    {inv.number} · due {formatDate(inv.dueDate)}
                  </span>
                  <span className="font-semibold tabular-nums">
                    {formatMoneyMinor(inv.outstandingMinor, inv.currency)}
                  </span>
                </li>
              ))}
              <li className="flex items-center justify-between pt-1">
                <span className="font-medium text-[var(--color-text-primary)]">Total due</span>
                <span className="text-base font-bold text-[var(--color-accent-text)] tabular-nums">
                  {formatMoneyMinor(totalDueMinor, currency)}
                </span>
              </li>
            </ul>
            <div className="flex flex-wrap justify-between gap-2">
              <Button asChild variant="secondary">
                <Link href={backHref}>
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  <span>Back to profile</span>
                </Link>
              </Button>
              <div className="flex flex-wrap gap-2">
                <Button asChild variant="secondary">
                  <Link href={payLaterHref}>Pay later</Link>
                </Button>
                <Button type="submit" disabled={busy}>
                  {busy ? "Saving..." : "Record payment"}
                </Button>
              </div>
            </div>
          </Card>
        </form>
      )}
    </JoinFrame>
  );
}

/** /enroll/payment?memberId=…[&invoiceId=…]: step 3, records the payment (or leaves the invoice due). */
export default function JoinPaymentScreen() {
  return (
    <JoinSuspense>
      <JoinPaymentContent />
    </JoinSuspense>
  );
}
