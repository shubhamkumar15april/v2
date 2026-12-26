"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { EmptyState } from "@/shared/ui/empty-state";
import { StatusBadge, invoicePaymentStatus } from "@/shared/ui/status-badge";
import {
  CollectPaymentForm,
  listInvoices,
  recordPayment as recordServerPayment,
  type PaymentFormValues,
} from "@/modules/billing";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/shared/config/mode";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { formatDate, formatMoneyMinor } from "@/shared/lib/format";
import { MemberCombobox } from "../../components/member-combobox";
import type { MemberOpenInvoice } from "../../components/panels/types";
import { JoinAlert, JoinFrame, JoinLoading, JoinSuspense, joinHref, useJoinMember, useJoinParams } from "./join-flow";

function JoinPaymentContent() {
  const router = useRouter();
  const params = useJoinParams();
  const demo = isDemoMode();
  const { authenticated, apiFetch, branchId } = useSession();
  const { state: demoState, recordPayment, getInvoiceOutstandingMinor } = useDemoStore();
  const { member, error: memberError } = useJoinMember(params.memberId);

  const [serverInvoices, setServerInvoices] = useState<{ memberId: string; items: MemberOpenInvoice[] } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [advance, setAdvance] = useState(false);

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
  const afterHref = (paymentId: string) =>
    joinHref(params.invoiceId || target ? "invoice" : "account", {
      ...params,
      invoiceId: params.invoiceId || target?.id || "",
      paymentId,
    });

  const record = async ({ amountMinor, method, externalReference }: PaymentFormValues): Promise<string | null> => {
    if (demo) {
      // The demo allocates oldest-due first, like the server does without explicit allocations.
      const res = recordPayment({ memberId: params.memberId, amountMinor, method, externalReference });
      if (!res.ok || !res.data) return res.error ?? "Failed to record payment.";
      router.push(afterHref(res.data.id));
      return null;
    }
    try {
      const data = await recordServerPayment(apiFetch, {
        memberId: params.memberId,
        amountMinor,
        currency,
        method,
        externalReference,
        ...(target
          ? { allocations: [{ invoiceId: target.id, amountMinor: Math.min(amountMinor, target.outstandingMinor) }] }
          : {}),
      });
      router.push(afterHref(data.payment.id));
      return null;
    } catch (err) {
      return err instanceof ApiProblemError ? err.message : "Payment collection failed.";
    }
  };

  if (!params.memberId) {
    return (
      <JoinFrame step="payment" params={params} title="Collect payment">
        <Card className="max-w-2xl space-y-4">
          <div>
            <CardTitle>Who is paying?</CardTitle>
            <p className="mt-1 text-sm text-[var(--color-text-secondary)]">
              Choose a member to see what they owe, then take the payment.
            </p>
          </div>
          <MemberCombobox
            id="join-pay-member"
            label="Member"
            value=""
            onChange={(memberId) => {
              if (memberId) router.push(joinHref("payment", { ...params, memberId }));
            }}
          />
        </Card>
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

      {!loaded ? (
        <JoinLoading label="Loading open invoices..." />
      ) : !target && advance ? (
        <div className="max-w-3xl space-y-3">
          <p className="text-sm text-[var(--color-text-secondary)]">
            There is no invoice yet, so Pay now is not available. The amount is kept as credit for this member.
          </p>
          <CollectPaymentForm
            idPrefix="join-advance"
            title="Record an advance payment"
            qrNote={member?.memberCode ?? ""}
            currency={currency}
            outstandingMinor={0}
            onCancel={() => setAdvance(false)}
            onSubmit={record}
          />
        </div>
      ) : !target ? (
        loadError ? null : (
          <EmptyState
            title="Nothing to collect"
            description="This member has no open invoice. Enroll them on a plan to raise one, or record money paid in advance."
            action={
              <>
                <Button type="button" size="sm" variant="secondary" onClick={() => setAdvance(true)}>
                  Record an advance
                </Button>
                <Button asChild size="sm">
                  <Link href={payLaterHref}>
                    <span>{params.invoiceId ? "Open invoice" : "Account history"}</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                </Button>
              </>
            }
          />
        )
      ) : (
        <div className="grid gap-6 @5xl:grid-cols-12">
          <div className="space-y-3 @5xl:col-span-8">
            <CollectPaymentForm
              key={target.id}
              idPrefix="join-pay"
              title={`Collect payment for ${target.number}`}
              qrNote={target.number}
              currency={currency}
              outstandingMinor={target.outstandingMinor}
              online={{ invoices: [target], onPaid: (paid) => router.push(afterHref(paid.paymentId ?? "")) }}
              cancelLabel="Pay later"
              onCancel={() => router.push(payLaterHref)}
              onSubmit={record}
            />
            <p className="text-xs text-[var(--color-text-secondary)]">
              A smaller amount leaves the invoice partly paid; the rest stays under dues.
            </p>
            <Button asChild variant="secondary" size="sm">
              <Link href={backHref}>
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>Back to profile</span>
              </Link>
            </Button>
          </div>

          <Card className="space-y-4 self-start @5xl:col-span-4">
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
          </Card>
        </div>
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
