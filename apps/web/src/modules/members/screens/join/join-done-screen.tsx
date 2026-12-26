"use client";

import React from "react";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { EmptyState } from "@/shared/ui/empty-state";
import { SummaryCard } from "@/shared/ui/summary-card";
import { StatusBadge, invoicePaymentStatus, membershipStatusTone } from "@/shared/ui/status-badge";
import { PAYMENT_METHOD_LABELS } from "@/modules/billing";
import { formatDate, formatDateTime, formatMoneyMinor, formatStatus } from "@/shared/lib/format";
import { useMemberAccount } from "./join-account";
import { JoinAlert, JoinFrame, JoinLoading, JoinSuspense, useJoinMember, useJoinParams } from "./join-flow";

const MESSAGE_LABELS: Record<string, { label: string; tone: "success" | "warning" | "neutral" }> = {
  queued: { label: "Queued", tone: "success" },
  skipped_opt_out: { label: "Skipped: no consent", tone: "warning" },
  deduplicated: { label: "Already queued", tone: "neutral" },
  skipped: { label: "Not sent", tone: "neutral" },
};

function JoinDoneContent() {
  const params = useJoinParams();
  const { member, error: memberError } = useJoinMember(params.memberId);
  const { account, error: accountError } = useMemberAccount(params.memberId);

  if (!params.memberId) {
    return (
      <JoinFrame step="account" params={params} title="Account history">
        <EmptyState
          title="No member selected"
          action={
            <Button asChild size="sm">
              <Link href="/members/new">Enroll and pay</Link>
            </Button>
          }
        />
      </JoinFrame>
    );
  }

  const membership = account?.memberships.find((m) => m.id === params.membershipId) ?? account?.memberships[0] ?? null;
  const invoice = account?.invoices.find((i) => i.id === params.invoiceId) ?? null;
  const invoiceBadge = invoice ? invoicePaymentStatus(invoice.status, invoice.outstandingMinor) : null;
  const totalDue = account?.invoices.reduce((sum, i) => sum + (i.status === "void" ? 0 : i.outstandingMinor), 0) ?? 0;
  const currency = invoice?.currency ?? member?.currency ?? "INR";
  const message = params.message ? (MESSAGE_LABELS[params.message] ?? null) : null;
  const profileHref = `/members/view?id=${encodeURIComponent(params.memberId)}`;

  return (
    <JoinFrame
      step="account"
      params={params}
      title="Account history"
      member={member}
      actions={
        <div className="flex flex-wrap gap-2">
          <Button asChild size="sm" variant="secondary">
            <Link href={profileHref}>Open profile</Link>
          </Button>
          <Button asChild size="sm">
            <Link href="/members/new">Enroll another</Link>
          </Button>
        </div>
      }
    >
      {memberError ? <JoinAlert>{memberError}</JoinAlert> : null}
      {accountError ? <JoinAlert>{accountError}</JoinAlert> : null}
      {params.membershipId ? (
        <p
          role="status"
          className="flex items-center gap-2 rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-3 text-sm font-medium text-[var(--color-success-text)]"
        >
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          Enrollment complete.
        </p>
      ) : null}

      {!account ? (
        <JoinLoading label="Loading account..." />
      ) : (
        <>
          <div className="grid gap-3 @xl:grid-cols-2 @5xl:grid-cols-4">
            <SummaryCard
              label="Plan"
              value={membership ? formatStatus(membership.status) : "No plan"}
              hint={membership ? `${membership.planName} · until ${formatDate(membership.endDate)}` : undefined}
              tone={membership?.status === "active" ? "success" : membership ? "warning" : "danger"}
            />
            <SummaryCard
              label="Invoice"
              value={invoiceBadge?.label ?? "—"}
              hint={invoice ? invoice.number : undefined}
              tone={
                invoiceBadge?.label === "Paid"
                  ? "success"
                  : invoiceBadge?.label === "Partly paid"
                    ? "warning"
                    : invoice
                      ? "danger"
                      : "neutral"
              }
            />
            <SummaryCard
              label="Total due"
              value={formatMoneyMinor(totalDue, currency)}
              tone={totalDue > 0 ? "danger" : "success"}
              hint={totalDue > 0 ? "Across open invoices" : "Nothing outstanding"}
            />
            <SummaryCard label="Member message" value={message?.label ?? "—"} tone={message?.tone ?? "neutral"} />
          </div>

          <div className="grid gap-4 @5xl:grid-cols-3">
            <Card className="space-y-4">
              <CardTitle className="text-sm">Memberships</CardTitle>
              {account.memberships.length === 0 ? (
                <p className="text-sm text-[var(--color-text-secondary)]">No memberships yet.</p>
              ) : (
                <ul className="space-y-2 text-xs">
                  {account.memberships.slice(0, 8).map((m) => (
                    <li
                      key={m.id}
                      className="flex items-center justify-between gap-2 border-b border-[var(--color-border)] pb-2"
                    >
                      <span>
                        <span className="font-medium text-[var(--color-text-primary)]">{m.planName}</span>
                        <br />
                        {formatDate(m.startDate)} – {formatDate(m.endDate)}
                      </span>
                      <StatusBadge tone={membershipStatusTone(m.status)} label={formatStatus(m.status)} />
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card className="space-y-4">
              <CardTitle className="text-sm">Invoices</CardTitle>
              {account.invoices.length === 0 ? (
                <p className="text-sm text-[var(--color-text-secondary)]">No invoices yet.</p>
              ) : (
                <ul className="space-y-2 text-xs">
                  {account.invoices.slice(0, 8).map((i) => {
                    const badge = invoicePaymentStatus(i.status, i.outstandingMinor);
                    return (
                      <li
                        key={i.id}
                        className="flex items-center justify-between gap-2 border-b border-[var(--color-border)] pb-2"
                      >
                        <span>
                          <Link
                            href={`/billing/invoices/view?id=${encodeURIComponent(i.id)}`}
                            className="font-medium text-[var(--color-accent-text)] hover:underline"
                          >
                            {i.number}
                          </Link>
                          <br />
                          {formatMoneyMinor(i.totalMinor, i.currency)} · due {formatDate(i.dueDate)}
                        </span>
                        <StatusBadge tone={badge.tone} label={badge.label} />
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>
            <Card className="space-y-4">
              <CardTitle className="text-sm">Payments</CardTitle>
              {account.payments.length === 0 ? (
                <p className="text-sm text-[var(--color-text-secondary)]">No payments yet.</p>
              ) : (
                <ul className="space-y-2 text-xs">
                  {account.payments.slice(0, 8).map((p) => (
                    <li
                      key={p.id}
                      className="flex items-center justify-between gap-2 border-b border-[var(--color-border)] pb-2"
                    >
                      <span>
                        {PAYMENT_METHOD_LABELS[p.method] ?? formatStatus(p.method)}
                        <br />
                        {formatDateTime(p.receivedAt)}
                      </span>
                      <span className="font-semibold tabular-nums">{formatMoneyMinor(p.amountMinor, p.currency)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </>
      )}
    </JoinFrame>
  );
}

/** /enroll/done?memberId=…: the last step, the member's account after enrollment. */
export default function JoinDoneScreen() {
  return (
    <JoinSuspense>
      <JoinDoneContent />
    </JoinSuspense>
  );
}
