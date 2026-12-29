"use client";

import React from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { formatDate, formatMoneyMinor } from "@/shared/lib/format";
import { SummaryRow } from "../enroll-pay-parts";
import type { Outcome } from "../enroll-pay-save";
import { joinHref } from "../join-flow";

/** Step 4: what was saved, and what to do next. */
export function DoneStep({ outcome, leadId, onRestart }: { outcome: Outcome; leadId: string; onRestart: () => void }) {
  const ids = {
    memberId: outcome.memberId,
    leadId,
    membershipId: outcome.membership?.id ?? "",
    invoiceId: outcome.invoice?.id ?? "",
    paymentId: outcome.paymentId,
  };
  const profileHref = `/members/view?id=${encodeURIComponent(outcome.memberId)}`;
  const invoice = outcome.invoice;
  const money = (minor: number) => formatMoneyMinor(minor, invoice?.currency ?? "INR");
  const dueMinor = invoice ? Math.max(0, invoice.totalMinor - outcome.paidMinor) : 0;
  return (
    <Card className="space-y-4">
      <div className="flex items-center gap-2.5">
        <CheckCircle2 className="h-6 w-6 text-[var(--color-success-text)]" aria-hidden="true" />
        <div>
          <CardTitle>{outcome.membership ? "Member enrolled" : "Member saved"}</CardTitle>
          <p className="text-sm text-[var(--color-text-secondary)]">
            <strong className="text-[var(--color-text-primary)]">{outcome.displayName}</strong>
            {outcome.memberCode ? <span className="tabular-nums"> · {outcome.memberCode}</span> : null}
          </p>
        </div>
      </div>

      {outcome.paymentError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--color-warning)]/35 bg-[var(--color-warning-bg)] p-3 text-sm text-[var(--color-warning-text)]"
        >
          <p className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>The member and invoice are saved, but the payment was not recorded: {outcome.paymentError}</span>
          </p>
          <Button asChild size="sm">
            <Link href={joinHref("payment", ids)}>Collect payment</Link>
          </Button>
        </div>
      ) : null}

      {outcome.waiting ? (
        <p
          role="status"
          className="rounded-lg border border-[var(--color-warning)]/35 bg-[var(--color-warning-bg)] p-3 text-sm text-[var(--color-warning-text)]"
        >
          {outcome.waiting}
        </p>
      ) : null}

      {outcome.linkOpen && invoice ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-4 text-sm"
        >
          <p>The online payment link still works. Open the invoice to see the payment arrive.</p>
          <Button asChild size="sm">
            <Link href={`/billing/invoices/view?id=${encodeURIComponent(invoice.id)}`}>Open invoice</Link>
          </Button>
        </div>
      ) : null}

      {outcome.membership && invoice ? (
        <dl className="grid gap-x-6 text-sm @xl:grid-cols-2">
          <SummaryRow
            term="Membership"
            value={`${formatDate(outcome.membership.startDate)} – ${formatDate(outcome.membership.endDate)}`}
          />
          <SummaryRow term="Invoice" value={`${invoice.number} · ${money(invoice.totalMinor)}`} />
          <SummaryRow term="Paid now" value={money(outcome.paidMinor)} />
          <SummaryRow term="Still due" value={money(dueMinor)} />
        </dl>
      ) : outcome.waiting ? null : (
        <p className="text-sm text-[var(--color-text-secondary)]">
          Saved without a plan. You can enroll them any time.
        </p>
      )}

      <div>
        <h3 className="mb-2 text-sm font-semibold">Next actions</h3>
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <Link href={profileHref}>Open member profile</Link>
          </Button>
          {outcome.membership ? (
            <>
              <Button asChild variant="secondary">
                <Link href={`/billing/invoices/view?id=${encodeURIComponent(ids.invoiceId)}`}>Invoice and receipt</Link>
              </Button>
              <Button asChild variant="secondary">
                <Link href={joinHref("message", ids)}>Send welcome message</Link>
              </Button>
            </>
          ) : outcome.waiting ? null : (
            <Button asChild variant="secondary">
              <Link href={`/members/new?memberId=${encodeURIComponent(outcome.memberId)}`}>Enroll in a plan</Link>
            </Button>
          )}
          <Button type="button" variant="secondary" onClick={onRestart}>
            Enroll another
          </Button>
        </div>
      </div>
    </Card>
  );
}
