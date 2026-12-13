import * as React from "react";
import { AlertTriangle, CheckCircle2, Clock, PauseCircle, XCircle } from "lucide-react";
import { cn } from "../lib/utils";

export type ForgeStatusTone = "active" | "warning" | "danger" | "neutral" | "scheduled";

const STATUS_STYLE: Record<ForgeStatusTone, string> = {
  active:
    "border-[var(--color-success)]/30 bg-[var(--color-success-bg)] text-[var(--color-success-text)]",
  warning:
    "border-[var(--color-warning)]/30 bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]",
  danger:
    "border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]",
  neutral:
    "border-[var(--color-border)] bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]",
  scheduled:
    "border-[var(--color-accent-text)]/30 bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]",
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
      return <AlertTriangle className={iconClass} aria-hidden="true" />;
  }
}

/**
 * Status badge always combines icon + text (never colour alone) at WCAG 2.2 AA contrast (Part 1 A24.2).
 */
export function StatusBadge({
  tone,
  label,
  className,
}: {
  tone: ForgeStatusTone;
  label: string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium",
        STATUS_STYLE[tone],
        className,
      )}
    >
      <StatusIcon tone={tone} />
      <span>{label}</span>
    </span>
  );
}
