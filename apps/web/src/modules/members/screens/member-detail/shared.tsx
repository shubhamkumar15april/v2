"use client";

// The member profile's building blocks, shared by the server and demo views so both look and behave the same:
// the at-a-glance row, the payment panel, the membership summary, the freeze form and the side cards.
import React, { useState } from "react";
import Link from "next/link";
import { CalendarCheck, CreditCard, Dumbbell, Wallet } from "lucide-react";
import { useOnlineStatus } from "@/shared/auth/online-context";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { Notice } from "@/shared/ui/notice";
import { RequiredMark } from "@/shared/ui/required-mark";
import { SummaryCard } from "@/shared/ui/summary-card";
import { addDaysIso, formatDate, formatMoneyMinor, formatStatus } from "@/shared/lib/format";
import {
  CollectPaymentForm,
  PAYMENT_METHOD_LABELS,
  type OnlinePaymentResult,
  type PayableInvoice,
  type PaymentFormValues,
} from "@/modules/billing";
import { assignmentPeriod, checkInSourceLabel, membershipStanding, type MembershipFacts } from "./member-detail-model";

export type Feedback = { tone: "success" | "error"; text: string } | null;

export function FeedbackNotice({ feedback }: { feedback: Feedback }) {
  return feedback ? <Notice tone={feedback.tone}>{feedback.text}</Notice> : null;
}

/** The four facts the desk looks for first. `outstandingMinor` null hides the balance (roles that cannot see money). */
export function MemberAtAGlance({
  membership,
  today,
  outstandingMinor,
  unallocatedMinor,
  currency,
  lastVisit,
  visitCount,
  trainerName,
}: {
  membership: MembershipFacts | null;
  today: string;
  outstandingMinor: number | null;
  unallocatedMinor: number | null;
  currency: string;
  lastVisit: string | null;
  visitCount: number;
  trainerName: string | null;
}) {
  const standing = membershipStanding(membership, today);
  const due = outstandingMinor ?? 0;
  return (
    <section aria-label="Member at a glance" className="grid grid-cols-2 gap-3 @4xl:grid-cols-4">
      <SummaryCard
        label="Membership"
        value={standing.value}
        hint={standing.hint}
        tone={standing.tone}
        icon={CalendarCheck}
      />
      {outstandingMinor !== null ? (
        <SummaryCard
          label="Balance due"
          value={formatMoneyMinor(due, currency)}
          hint={
            due > 0
              ? "Collect below"
              : (unallocatedMinor ?? 0) > 0
                ? `${formatMoneyMinor(unallocatedMinor ?? 0, currency)} credit`
                : "Nothing due"
          }
          tone={due > 0 ? "danger" : "success"}
          icon={Wallet}
        />
      ) : null}
      <SummaryCard
        label="Last visit"
        value={lastVisit ? formatDate(lastVisit) : "Never"}
        hint={visitCount > 0 ? `${visitCount} recent check-in${visitCount === 1 ? "" : "s"}` : "No check-ins yet"}
        icon={CreditCard}
      />
      <SummaryCard
        label="Trainer"
        value={trainerName ?? "Unassigned"}
        hint={trainerName ? "Current assignment" : "Assign one below"}
        icon={Dumbbell}
      />
    </section>
  );
}

/** What a recorded payment came to, shown after the form closes. */
export interface RecordedMemberPayment {
  paymentId: string | null;
  amountMinor: number;
  currency: string;
  method: string;
  invoiceId: string | null;
  unallocatedMinor: number;
}

/**
 * Dues and Pay now. While money is due it shows the amount and a Collect payment button; the button opens the
 * shared payment form. After a payment it shows what was recorded, with links to the invoice (the printable one,
 * with its payment history) and the payment. `prefillMinor` sets the amount when the form opens (a new renewal's
 * invoice); the form remounts when it changes.
 */
export function MemberPaymentPanel({
  outstandingMinor,
  currency,
  memberCode,
  enrolled,
  open,
  onOpenChange,
  prefillMinor,
  invoices,
  onRecord,
  onPaidOnline,
}: {
  outstandingMinor: number;
  currency: string;
  memberCode: string;
  enrolled: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  prefillMinor: number | null;
  /** The member's open invoices, oldest first, for Pay online; null while they load. */
  invoices: readonly PayableInvoice[] | null;
  onRecord: (values: PaymentFormValues) => Promise<RecordedMemberPayment | string> | RecordedMemberPayment | string;
  /** After Razorpay confirmed a payment: read the profile again. */
  onPaidOnline?: (payment: OnlinePaymentResult) => void;
}) {
  const [recorded, setRecorded] = useState<RecordedMemberPayment | null>(null);

  if (recorded) {
    return (
      <div
        role="status"
        className="no-print flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-3 text-sm"
      >
        <div className="space-y-0.5">
          <p className="font-semibold text-[var(--color-success-text)]">
            Payment of {formatMoneyMinor(recorded.amountMinor, recorded.currency)} recorded (
            {PAYMENT_METHOD_LABELS[recorded.method] ?? formatStatus(recorded.method)}).
          </p>
          <p className="text-[var(--color-text-secondary)]">
            {outstandingMinor > 0
              ? `${formatMoneyMinor(outstandingMinor, currency)} is still due.`
              : "Nothing is due now."}
            {recorded.unallocatedMinor > 0
              ? ` ${formatMoneyMinor(recorded.unallocatedMinor, recorded.currency)} is kept as credit.`
              : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {recorded.invoiceId ? (
            <Button asChild size="sm">
              <Link href={`/billing/invoices/view?id=${encodeURIComponent(recorded.invoiceId)}`}>
                View invoice &amp; receipt
              </Link>
            </Button>
          ) : null}
          {recorded.paymentId ? (
            <Button asChild size="sm" variant="secondary">
              <Link href={`/billing/payments/view?id=${encodeURIComponent(recorded.paymentId)}`}>View payment</Link>
            </Button>
          ) : null}
          <Button type="button" size="sm" variant="ghost" onClick={() => setRecorded(null)}>
            Dismiss
          </Button>
        </div>
      </div>
    );
  }

  if (outstandingMinor <= 0 && !open) return null;

  return (
    <div className="no-print space-y-3">
      {!open ? (
        <Card className="flex flex-wrap items-center justify-between gap-3 border border-[var(--color-accent)]/40 bg-[var(--color-accent-soft)]/25">
          <div>
            <p className="text-xs font-semibold tracking-wider text-[var(--color-accent-text)] uppercase">
              {enrolled ? "Enrolled · payment pending" : "Balance due"}
            </p>
            <p className="mt-0.5 text-lg font-semibold tabular-nums text-[var(--color-text-primary)]">
              {formatMoneyMinor(outstandingMinor, currency)}
            </p>
          </div>
          <Button type="button" onClick={() => onOpenChange(true)}>
            <CreditCard className="h-4 w-4" aria-hidden="true" />
            <span>Collect payment</span>
          </Button>
        </Card>
      ) : (
        <CollectPaymentForm
          key={prefillMinor ?? outstandingMinor}
          idPrefix="member-pay"
          title={`Collect payment · ${formatMoneyMinor(outstandingMinor, currency)} due`}
          qrNote={memberCode}
          currency={currency}
          outstandingMinor={prefillMinor ?? outstandingMinor}
          onCancel={() => onOpenChange(false)}
          online={{
            invoices,
            onPaid: (payment) => {
              setRecorded({ ...payment, method: "razorpay", unallocatedMinor: 0 });
              onOpenChange(false);
              onPaidOnline?.(payment);
            },
          }}
          onSubmit={async (values) => {
            const result = await onRecord(values);
            if (typeof result === "string") return result;
            setRecorded(result);
            onOpenChange(false);
            return null;
          }}
        />
      )}
    </div>
  );
}

/** Plan name, dates and status at the top of the Membership card. */
export function MembershipHeading({ membership }: { membership: MembershipFacts | null }) {
  if (!membership) return <CardTitle>Membership</CardTitle>;
  return (
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div>
        <CardTitle>{membership.planName || "Membership"}</CardTitle>
        <p className="mt-0.5 text-sm tabular-nums text-[var(--color-text-secondary)]">
          {formatDate(membership.startDate)} to {formatDate(membership.endDate)}
        </p>
      </div>
      <span className="rounded-full border border-[var(--color-border)] px-2.5 py-0.5 text-xs font-medium">
        {formatStatus(membership.status)}
      </span>
    </div>
  );
}

export interface FreezeValues {
  startDate: string;
  plannedResumeDate: string;
  reason: string;
}

const FREEZE_PRESETS = [
  { label: "1 week", days: 7 },
  { label: "2 weeks", days: 14 },
  { label: "1 month", days: 30 },
] as const;

/** Freeze dates and reason. Defaults to the branch's today and a week later; mounts only when opened. */
export function FreezeForm({
  today,
  busy,
  onSubmit,
  onCancel,
}: {
  today: string;
  busy: boolean;
  onSubmit: (values: FreezeValues) => void;
  onCancel: () => void;
}) {
  const [startDate, setStartDate] = useState(today);
  const [plannedResumeDate, setPlannedResumeDate] = useState(() => addDaysIso(today, 7));
  const [reason, setReason] = useState("");
  const field = "field w-full";
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({ startDate, plannedResumeDate, reason });
      }}
      className="space-y-3 rounded-md bg-[var(--color-bg-subtle)] p-4"
    >
      <div className="grid gap-3 @xl:grid-cols-2">
        <div>
          <label htmlFor="frz-start" className="mb-1 block text-xs font-medium">
            Start date
          </label>
          <input
            id="frz-start"
            type="date"
            required
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className={field}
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
            min={startDate}
            value={plannedResumeDate}
            onChange={(e) => setPlannedResumeDate(e.target.value)}
            className={field}
          />
          <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Freeze length">
            {FREEZE_PRESETS.map((p) => (
              <Button
                key={p.days}
                type="button"
                size="sm"
                variant="secondary"
                aria-pressed={plannedResumeDate === addDaysIso(startDate || today, p.days)}
                onClick={() => setPlannedResumeDate(addDaysIso(startDate || today, p.days))}
              >
                {p.label}
              </Button>
            ))}
          </div>
        </div>
      </div>
      <div>
        <label htmlFor="frz-reason" className="mb-1 block text-xs font-medium">
          Reason
          <RequiredMark />
        </label>
        <input id="frz-reason" required value={reason} onChange={(e) => setReason(e.target.value)} className={field} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>
          Confirm freeze
        </Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** The quiet cancel action at the foot of the Membership card; the caller confirms with a ConfirmDialog. */
export function CancelMembershipAction({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  const online = useOnlineStatus();
  return (
    <div className="border-t border-[var(--color-border)] pt-3">
      <button
        type="button"
        disabled={disabled || !online}
        title={online ? undefined : "Connection required while offline"}
        onClick={onClick}
        className="text-sm font-medium text-[var(--color-danger-text)] hover:underline disabled:opacity-50"
      >
        Cancel membership
      </button>
    </div>
  );
}

/**
 * The confirmation for cancelling a membership. A typed reason is required (owner decision) and recorded with the
 * cancellation. Mount it only while open, so each attempt starts with an empty reason.
 */
export function CancelMembershipDialog({
  memberName,
  onClose,
  onConfirm,
}: {
  memberName: string;
  onClose: () => void;
  onConfirm: (reason: string) => void | Promise<void>;
}) {
  const [reason, setReason] = useState("");
  const why = reason.trim();
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Cancel membership"
      description={`Cancel ${memberName}'s membership immediately?`}
      consequence="Status becomes cancelled immediately. No automatic refund is issued."
      confirmLabel="Cancel membership"
      confirmDisabled={!why}
      onConfirm={() => onConfirm(why)}
    >
      <label htmlFor="cancel-membership-reason" className="mb-1 block text-xs font-medium">
        Reason for cancelling <RequiredMark />
      </label>
      <textarea
        id="cancel-membership-reason"
        required
        rows={2}
        maxLength={300}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        className="field w-full"
      />
    </ConfirmDialog>
  );
}

export interface TrainerHistoryItem {
  id: string;
  name: string;
  assignedFrom: string;
  assignedTo: string | null;
}

export function TrainerCard({
  currentName,
  options,
  history,
  canAssign,
  busy,
  onAssign,
}: {
  currentName: string | null;
  options: { id: string; name: string }[];
  history: TrainerHistoryItem[];
  canAssign: boolean;
  busy: boolean;
  onAssign: (trainerId: string) => void;
}) {
  const [selected, setSelected] = useState("");
  return (
    <Card>
      <CardTitle>Trainer</CardTitle>
      <p className="mt-1 text-sm">
        Current: <strong>{currentName ?? "Unassigned"}</strong>
      </p>
      {canAssign ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <select
            aria-label="Assign trainer"
            value={selected}
            onChange={(e) => setSelected(e.target.value)}
            className="field min-w-0 flex-1"
          >
            <option value="">Select trainer...</option>
            {options.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <Button type="button" variant="secondary" disabled={!selected || busy} onClick={() => onAssign(selected)}>
            Assign
          </Button>
        </div>
      ) : null}
      {history.length > 0 ? (
        <ul className="mt-3 space-y-1 text-xs text-[var(--color-text-secondary)]">
          {history.map((a) => (
            <li key={a.id} className="flex justify-between gap-2">
              <span className="truncate">{a.name}</span>
              <span className="shrink-0 tabular-nums">{assignmentPeriod(a.assignedFrom, a.assignedTo)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}

export function CheckInsCard({ items }: { items: { id: string; gymDay: string; source: string }[] }) {
  return (
    <Card>
      <CardTitle>Recent check-ins</CardTitle>
      {items.length === 0 ? (
        <p className="mt-2 text-sm text-[var(--color-text-secondary)]">No check-ins recorded.</p>
      ) : (
        <ul className="mt-3 space-y-1.5 text-sm">
          {items.map((a) => (
            <li key={a.id} className="flex justify-between border-b border-[var(--color-border)] pb-1.5">
              <span className="tabular-nums">{formatDate(a.gymDay)}</span>
              <span className="text-xs text-[var(--color-text-secondary)]">{checkInSourceLabel(a.source)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function BookingsCard({
  items,
}: {
  items: { id: string; classId: string; className: string; status: string }[];
}) {
  return (
    <Card>
      <CardTitle>Upcoming class bookings</CardTitle>
      {items.length === 0 ? (
        <p className="mt-2 text-sm text-[var(--color-text-secondary)]">No active bookings.</p>
      ) : (
        <ul className="mt-3 space-y-1.5 text-sm">
          {items.map((b) => (
            <li key={b.id} className="flex justify-between border-b border-[var(--color-border)] pb-1.5">
              <Link
                href={`/classes/view?id=${encodeURIComponent(b.classId)}`}
                className="text-[var(--color-accent-text)] hover:underline"
              >
                {b.className}
              </Link>
              <span className="text-xs text-[var(--color-text-secondary)]">{formatStatus(b.status)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
