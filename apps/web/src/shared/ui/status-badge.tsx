import * as React from "react";
import { CheckCircle2, Circle, Clock, PauseCircle, XCircle } from "lucide-react";
import { formatStatus } from "../lib/format";
import { cn } from "../lib/utils";

export type ForgeStatusTone = "active" | "warning" | "danger" | "neutral" | "scheduled";

const STATUS_STYLE: Record<ForgeStatusTone, string> = {
  active: "border-[var(--color-success)]/20 bg-[var(--color-success-bg)] text-[var(--color-success-text)]",
  warning: "border-[var(--color-warning)]/20 bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]",
  danger: "border-[var(--color-danger)]/20 bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]",
  neutral: "border-[var(--color-border)] bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]",
  scheduled: "border-[var(--color-accent-text)]/20 bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]",
};

function StatusIcon({ tone }: { tone: ForgeStatusTone }) {
  const iconClass = "h-3 w-3 shrink-0";
  switch (tone) {
    case "active":
      return <CheckCircle2 className={cn(iconClass, "text-[var(--color-success)]")} aria-hidden="true" />;
    case "warning":
      return <PauseCircle className={cn(iconClass, "text-[var(--color-warning)]")} aria-hidden="true" />;
    case "danger":
      return <XCircle className={cn(iconClass, "text-[var(--color-danger)]")} aria-hidden="true" />;
    case "scheduled":
      return <Clock className={iconClass} aria-hidden="true" />;
    default:
      return <Circle className={iconClass} aria-hidden="true" />;
  }
}

/** A raw status code such as "partially_paid" is shown as "Partially paid"; any other label is shown as written. */
const RAW_STATUS = /^[a-z]+(?:[ _-][a-z]+)*$/;

/**
 * Status badge always combines icon + text (never colour alone) at WCAG 2.2 AA contrast (Part 1 A24.2).
 */
export function StatusBadge({ tone, label, className }: { tone: ForgeStatusTone; label: string; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium",
        STATUS_STYLE[tone],
        className,
      )}
    >
      <StatusIcon tone={tone} />
      <span>{RAW_STATUS.test(label) ? formatStatus(label) : label}</span>
    </span>
  );
}

/**
 * Invoice payment status as the desk says it: Paid, Partly paid, Due, Overdue or Void. Overdue needs `due`, and follows
 * the rule of the owner's "Overdue dues" alert: money still owed after the due date.
 */
export function invoicePaymentStatus(
  status: string,
  outstandingMinor?: number | null,
  due?: { on: string; today: string },
): {
  tone: ForgeStatusTone;
  label: string;
} {
  if (due && due.on < due.today && status !== "paid" && status !== "void" && outstandingMinor !== 0)
    return { tone: "danger", label: "Overdue" };
  switch (status) {
    case "paid":
      return { tone: "active", label: "Paid" };
    case "partially_paid":
      return { tone: "warning", label: "Partly paid" };
    case "void":
      return { tone: "neutral", label: "Void" };
    default:
      return outstandingMinor === 0
        ? { tone: "active", label: "Paid" }
        : { tone: due ? "warning" : "danger", label: "Due" };
  }
}

/** Membership or member access status → badge tone. */
export function membershipStatusTone(status: string): ForgeStatusTone {
  switch (status) {
    case "active":
      return "active";
    case "scheduled":
      return "scheduled";
    case "frozen":
      return "warning";
    case "expired":
    case "cancelled":
      return "danger";
    default:
      return "neutral";
  }
}
