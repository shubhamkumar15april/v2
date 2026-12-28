import React from "react";
import Link from "next/link";
import { cn } from "../lib/utils";

export type SummaryTone = "neutral" | "success" | "warning" | "danger" | "accent";

const TONE: Record<SummaryTone, string> = {
  neutral: "text-[var(--color-text-primary)]",
  success: "text-[var(--color-success-text)]",
  warning: "text-[var(--color-warning-text)]",
  danger: "text-[var(--color-danger-text)]",
  accent: "text-[var(--color-accent-text)]",
};

/** A compact headline figure (label, value, one line of context). With `href` the whole card is a link. */
export function SummaryCard({
  label,
  value,
  hint,
  tone = "neutral",
  icon: Icon,
  href,
  className,
}: {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  tone?: SummaryTone;
  icon?: React.ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;
  href?: string;
  className?: string;
}) {
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-[var(--color-text-secondary)]">{label}</p>
        {Icon ? <Icon className="h-4 w-4 text-[var(--color-text-secondary)]" aria-hidden="true" /> : null}
      </div>
      <p
        className={cn(
          "stat-value font-display mt-1.5 text-[22px] leading-8 font-semibold tracking-tight tabular-nums",
          TONE[tone],
        )}
      >
        {value}
      </p>
      {hint ? <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">{hint}</p> : null}
    </>
  );
  const frame = cn(
    "glass-panel block min-w-0 rounded-2xl border border-[var(--color-border)] p-4",
    href && "transition-colors hover:border-[var(--color-border-strong)] hover:bg-[var(--color-bg-hover)]",
    className,
  );
  return href ? (
    <Link href={href} className={frame}>
      {body}
    </Link>
  ) : (
    <div className={frame}>{body}</div>
  );
}
