"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CreditCard } from "lucide-react";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { PaidInvoiceReceiptCard, type GeneratedInvoiceDocument } from "@/modules/billing";
import { MemberStatusBadge } from "../../components/member-status-badge";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { useDemoStore } from "@/demo/demo-store";
import type { DemoPayment } from "@/demo/types";
import { addDaysIso, formatMoneyMinor, formatDate } from "@/shared/lib/format";
import { RequiredMark } from "@/shared/ui/required-mark";

// Demo-mode member detail view, moved out of app/(operations)/members/[id]/page.tsx (now members/view) unchanged (RefactoringRoadmap R12).

export function DemoMemberDetailView({ id }: { id: string }) {
  const searchParams = useSearchParams();
  const enrolledParam = searchParams.get("enrolled") === "1";
  const invoiceIdParam = searchParams.get("invoiceId");
  const {
    state,
    getDerivedMemberStatus,
    getMemberActiveMembership,
    getMemberOutstandingMinor,
    getMemberUnallocatedMinor,
    getInvoiceOutstandingMinor,
    getCurrentTrainerForMember,
    freezeMembership,
    resumeMembership,
    cancelMembership,
    renewMembership,
    assignTrainer,
    recordPayment,
  } = useDemoStore();

  const member = state.members.find((m) => m.id === id);
  const [freezeOpen, setFreezeOpen] = useState(false);
  const [freezeStart, setFreezeStart] = useState(state.todayGymDay);
  const [freezeResume, setFreezeResume] = useState(addDaysIso(state.todayGymDay, 7));
  const [freezeReason, setFreezeReason] = useState("");
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [renewPlanVersionId, setRenewPlanVersionId] = useState(state.plans[0]?.currentVersionId ?? "");
  const [selectedTrainerId, setSelectedTrainerId] = useState("");
  const [payBoxOpen, setPayBoxOpen] = useState(false);
  const [payMajor, setPayMajor] = useState("0");
  const [payMethod, setPayMethod] = useState<DemoPayment["method"]>("upi_manual");
  const [payReference, setPayReference] = useState("");
  const [paidInvoiceDoc, setPaidInvoiceDoc] = useState<GeneratedInvoiceDocument | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  if (!member) {
    return (
      <div className="space-y-4">
        <PageHeader title="Member not found" backHref="/members" />
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">No member record exists for ID {id}.</p>
        </Card>
      </div>
    );
  }

  const derivedStatus = getDerivedMemberStatus(member.id);
  const currentMs = getMemberActiveMembership(member.id);
  const outstanding = getMemberOutstandingMinor(member.id);
  const unallocated = getMemberUnallocatedMinor(member.id);
  const currentTrainer = getCurrentTrainerForMember(member.id);
  const memberCheckIns = state.attendance.filter((a) => a.memberId === member.id).slice(0, 10);
  const memberBookings = state.bookings.filter((b) => b.memberId === member.id && b.status !== "cancelled");
  const assignmentHistory = state.trainerAssignments.filter((a) => a.memberId === member.id);

  const handleFreeze = (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentMs) return;
    const res = freezeMembership({
      membershipId: currentMs.id,
      startDate: freezeStart,
      plannedResumeDate: freezeResume,
      reason: freezeReason,
    });
    setFeedback(res.ok ? "Membership frozen." : (res.error ?? "Freeze rejected."));
    if (res.ok) setFreezeOpen(false);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${member.firstName} ${member.lastName}`}
        subtitle={`${member.memberCode} · ${member.phone ?? "No phone"} · ${member.email ?? "No email"}`}
        breadcrumbs={[{ label: "Members", href: "/members" }, { label: `${member.firstName} ${member.lastName}` }]}
        status={<MemberStatusBadge status={derivedStatus} />}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="secondary">
              <Link href={`/members/history?id=${member.id}`}>History</Link>
            </Button>
          </div>
        }
      />

      {feedback ? (
        <p
          role="status"
          className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-3 text-sm text-[var(--color-text-primary)]"
        >
          {feedback}
        </p>
      ) : null}

      {paidInvoiceDoc ? (
        <PaidInvoiceReceiptCard doc={paidInvoiceDoc} onDismiss={() => setPaidInvoiceDoc(null)} />
      ) : null}

      {(enrolledParam || outstanding > 0) && !paidInvoiceDoc ? (
        <Card className="no-print space-y-4 border border-[var(--color-accent)]/40 bg-[var(--color-accent-soft)]/25">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold tracking-wider text-[var(--color-accent-text)] uppercase">
                {enrolledParam ? "Enrollment Confirmed · Payment Pending" : "Outstanding Balance Due"}
              </p>
              <p className="mt-0.5 text-sm font-semibold text-[var(--color-text-primary)]">
                Amount payable:{" "}
                <span className="tabular-nums text-[var(--color-accent-text)]">
                  {formatMoneyMinor(outstanding, state.branch.currency)}
                </span>
              </p>
            </div>
            {!payBoxOpen && outstanding > 0 ? (
              <Button
                type="button"
                onClick={() => {
                  setPayMajor((outstanding / 100).toFixed(2).replace(/\.00$/, ""));
                  setPayBoxOpen(true);
                }}
              >
                <CreditCard className="h-4 w-4" aria-hidden="true" />
                <span>Pay now</span>
              </Button>
            ) : null}
          </div>

          {payBoxOpen ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const amountMinor = Math.round(Number(payMajor || "0") * 100);
                if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
                  setFeedback("Enter a positive payment amount.");
                  return;
                }
                const res = recordPayment({
                  memberId: member.id,
                  amountMinor,
                  method: payMethod,
                  externalReference: payReference.trim() || null,
                });
                if (!res.ok || !res.data) {
                  setFeedback(res.error ?? "Payment failed.");
                  return;
                }
                const targetInv =
                  (invoiceIdParam ? state.invoices.find((inv) => inv.id === invoiceIdParam) : null) ??
                  state.invoices.find((inv) => inv.memberId === member.id && inv.status !== "void");
                const invTotal = targetInv?.totalMinor ?? amountMinor;
                const invRemaining = targetInv
                  ? Math.max(0, getInvoiceOutstandingMinor(targetInv.id) - amountMinor)
                  : 0;
                setPaidInvoiceDoc({
                  invoiceId: targetInv?.id ?? null,
                  invoiceNumber: targetInv?.number ?? null,
                  invoiceStatus: invRemaining === 0 ? "paid" : "partially_paid",
                  issueDate: targetInv?.issueDate ?? state.todayGymDay,
                  dueDate: targetInv?.dueDate ?? state.todayGymDay,
                  totalMinor: invTotal,
                  allocatedMinor: invTotal - invRemaining,
                  outstandingMinor: invRemaining,
                  lines: targetInv?.lines.map((l) => ({
                    id: l.id,
                    description: l.description,
                    quantity: l.quantity,
                    amountMinor: l.amountMinor,
                  })),
                  receiptNumber: `RCPT-${res.data.id.slice(-6).toUpperCase()}`,
                  paymentId: res.data.id,
                  branchName: state.branch.name,
                  memberName: `${member.firstName} ${member.lastName}`.trim(),
                  memberCode: member.memberCode,
                  amountPaidMinor: res.data.amountMinor,
                  netAllocatedMinor: Math.min(res.data.amountMinor, invTotal),
                  unallocatedMinor: Math.max(0, res.data.amountMinor - invTotal),
                  currency: res.data.currency,
                  method: res.data.method,
                  reference: res.data.externalReference,
                  issuedAt: res.data.receivedAt,
                });
                setPayBoxOpen(false);
                setPayReference("");
                setFeedback("Payment completed and paid invoice generated below.");
              }}
              className="grid gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-4 sm:grid-cols-4"
            >
              <div>
                <label htmlFor="demo-prof-pay-amt" className="mb-1 block text-xs font-medium">
                  Amount ({state.branch.currency})
                </label>
                <input
                  id="demo-prof-pay-amt"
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
                <label htmlFor="demo-prof-pay-method" className="mb-1 block text-xs font-medium">
                  Method
                </label>
                <select
                  id="demo-prof-pay-method"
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
                <label htmlFor="demo-prof-pay-ref" className="mb-1 block text-xs font-medium">
                  Reference / UTR
                </label>
                <input
                  id="demo-prof-pay-ref"
                  placeholder="Optional UTR/Slip #"
                  value={payReference}
                  onChange={(e) => setPayReference(e.target.value)}
                  className="min-h-10 w-full rounded border border-[var(--color-border)] px-2.5 text-sm"
                />
              </div>
              <div className="flex items-end gap-2">
                <Button type="submit" className="flex-1">
                  Confirm &amp; generate invoice
                </Button>
                <Button type="button" variant="secondary" onClick={() => setPayBoxOpen(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          ) : null}
        </Card>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="space-y-3 lg:col-span-2">
          <div className="flex items-center justify-between">
            <CardTitle>Membership</CardTitle>
            {currentMs ? (
              <span className="tabular-nums text-xs text-[var(--color-text-secondary)]">
                {formatDate(currentMs.startDate)} to {formatDate(currentMs.endDate)} ({currentMs.status})
              </span>
            ) : null}
          </div>

          {currentMs ? (
            <div className="flex flex-wrap gap-2">
              {currentMs.status === "active" ? (
                <Button type="button" variant="secondary" onClick={() => setFreezeOpen((v) => !v)}>
                  Freeze membership
                </Button>
              ) : null}
              {currentMs.status === "frozen" ? (
                <Button
                  type="button"
                  onClick={() => {
                    const res = resumeMembership(currentMs.id);
                    setFeedback(res.ok ? "Membership resumed." : (res.error ?? "Resume failed."));
                  }}
                >
                  Resume now
                </Button>
              ) : null}
              {(state.activeRole === "owner" || state.activeRole === "manager") &&
              currentMs.status !== "cancelled" &&
              currentMs.status !== "expired" ? (
                <Button type="button" variant="danger" onClick={() => setCancelConfirmOpen(true)}>
                  Cancel membership
                </Button>
              ) : null}
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-sm text-[var(--color-text-secondary)]">No membership on record.</p>
              <Button asChild>
                <Link href={`/members/new?memberId=${encodeURIComponent(member.id)}`}>Enroll in plan</Link>
              </Button>
            </div>
          )}

          {freezeOpen && currentMs ? (
            <form onSubmit={handleFreeze} className="space-y-3 rounded-md bg-[var(--color-bg-subtle)] p-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="frz-start" className="mb-1 block text-xs font-medium">
                    Start date
                  </label>
                  <input
                    id="frz-start"
                    type="date"
                    required
                    value={freezeStart}
                    onChange={(e) => setFreezeStart(e.target.value)}
                    className="min-h-11 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2 text-sm text-[var(--color-text-primary)]"
                  />
                </div>
                <div>
                  <label htmlFor="frz-resume" className="mb-1 block text-xs font-medium">
                    Planned resume date
                  </label>
                  <input
                    id="frz-resume"
                    type="date"
                    required
                    min={freezeStart}
                    value={freezeResume}
                    onChange={(e) => setFreezeResume(e.target.value)}
                    className="min-h-11 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2 text-sm text-[var(--color-text-primary)]"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="frz-reason" className="mb-1 block text-xs font-medium">
                  Reason
                  <RequiredMark />
                </label>
                <input
                  id="frz-reason"
                  required
                  value={freezeReason}
                  onChange={(e) => setFreezeReason(e.target.value)}
                  className="min-h-11 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2 text-sm text-[var(--color-text-primary)]"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="submit">Confirm freeze</Button>
                <Button type="button" variant="secondary" onClick={() => setFreezeOpen(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          ) : null}

          {currentMs && (currentMs.status === "active" || currentMs.status === "expired") ? (
            <div id="renew" className="border-t border-[var(--color-border)] pt-3">
              <p className="mb-2 text-xs font-semibold uppercase text-[var(--color-text-secondary)]">Quick renew</p>
              <div className="flex flex-wrap gap-2">
                <select
                  aria-label="Renewal plan"
                  value={renewPlanVersionId}
                  onChange={(e) => setRenewPlanVersionId(e.target.value)}
                  className="min-h-11 min-w-0 max-w-full flex-1 rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 text-sm text-[var(--color-text-primary)]"
                >
                  {state.plans.filter((p) => p.active).length === 0 ? <option value="">No active plans</option> : null}
                  {state.plans
                    .filter((p) => p.active)
                    .map((p) => {
                      const v = p.versions.find((ver) => ver.id === p.currentVersionId);
                      return (
                        <option key={p.id} value={p.currentVersionId}>
                          {p.name} ({v ? formatMoneyMinor(v.priceMinor, v.currency) : ""})
                        </option>
                      );
                    })}
                </select>
                <Button
                  type="button"
                  disabled={!renewPlanVersionId}
                  onClick={() => {
                    const res = renewMembership({
                      membershipId: currentMs.id,
                      planVersionId: renewPlanVersionId,
                    });
                    setFeedback(
                      res.ok && res.data
                        ? `Renewed! Created invoice ${res.data.invoice.number} (status: open).`
                        : (res.error ?? "Renewal blocked."),
                    );
                  }}
                >
                  Renew membership
                </Button>
              </div>
            </div>
          ) : null}
        </Card>

        <div className="space-y-4">
          <Card>
            <CardTitle>Balances</CardTitle>
            <dl className="mt-3 space-y-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-[var(--color-text-secondary)]">Outstanding</dt>
                <dd className="tabular-nums font-semibold text-[var(--color-danger-text)]">
                  {formatMoneyMinor(outstanding, state.branch.currency)}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--color-text-secondary)]">Unallocated credit</dt>
                <dd className="tabular-nums font-semibold text-[var(--color-success-text)]">
                  {formatMoneyMinor(unallocated, state.branch.currency)}
                </dd>
              </div>
            </dl>
          </Card>

          <Card>
            <CardTitle>Trainer assignment</CardTitle>
            <p className="mt-1 text-sm">
              Current: <strong>{currentTrainer?.name ?? "Unassigned"}</strong>
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <select
                aria-label="Assign trainer"
                value={selectedTrainerId}
                onChange={(e) => setSelectedTrainerId(e.target.value)}
                className="min-h-11 min-w-0 flex-1 rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 text-sm text-[var(--color-text-primary)]"
              >
                <option value="">Select trainer...</option>
                {state.trainers
                  .filter((t) => t.status === "active")
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
              </select>
              <Button
                type="button"
                variant="secondary"
                disabled={!selectedTrainerId}
                onClick={() => {
                  if (!selectedTrainerId) return;
                  const res = assignTrainer(member.id, selectedTrainerId);
                  setFeedback(res.ok ? "Trainer assigned." : (res.error ?? "Assignment failed."));
                }}
              >
                Assign
              </Button>
            </div>
            {assignmentHistory.length > 0 ? (
              <ul className="mt-3 space-y-1 text-xs text-[var(--color-text-secondary)]">
                {assignmentHistory.map((a) => {
                  const t = state.trainers.find((tr) => tr.id === a.trainerId);
                  return (
                    <li key={a.id}>
                      {t?.name ?? a.trainerId}: {a.assignedFrom} → {a.assignedTo ?? "Present"}
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </Card>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardTitle>Last 10 check-ins</CardTitle>
          {memberCheckIns.length === 0 ? (
            <p className="mt-2 text-sm text-[var(--color-text-secondary)]">No check-ins recorded.</p>
          ) : (
            <ul className="mt-3 space-y-1.5 text-sm">
              {memberCheckIns.map((a) => (
                <li key={a.id} className="flex justify-between border-b border-[var(--color-border)] pb-1.5">
                  <span className="tabular-nums">{formatDate(a.gymDay)}</span>
                  <span className="text-xs text-[var(--color-text-secondary)]">{a.source}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardTitle>Upcoming class bookings</CardTitle>
          {memberBookings.length === 0 ? (
            <p className="mt-2 text-sm text-[var(--color-text-secondary)]">No active bookings.</p>
          ) : (
            <ul className="mt-3 space-y-1.5 text-sm">
              {memberBookings.map((b) => {
                const cls = state.classes.find((c) => c.id === b.classId);
                return (
                  <li key={b.id} className="flex justify-between border-b border-[var(--color-border)] pb-1.5">
                    <Link href={`/classes/view?id=${b.classId}`} className="text-[var(--color-accent)] hover:underline">
                      {cls?.name ?? b.classId}
                    </Link>
                    <span className="text-xs uppercase">{b.status}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      {currentMs ? (
        <ConfirmDialog
          open={cancelConfirmOpen}
          onOpenChange={setCancelConfirmOpen}
          title="Cancel membership"
          description={`Cancel ${member.firstName} ${member.lastName}'s membership immediately?`}
          consequence="Status becomes cancelled immediately. No automatic refund is issued."
          confirmLabel="Cancel membership"
          onConfirm={() => {
            cancelMembership(currentMs.id);
            setCancelConfirmOpen(false);
            setFeedback("Membership cancelled (no automatic refund).");
          }}
        />
      ) : null}
    </div>
  );
}
