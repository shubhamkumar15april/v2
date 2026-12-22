import React from "react";
import Link from "next/link";
import { Check } from "lucide-react";
import { cn } from "../lib/utils";

export interface FlowStep {
  id: string;
  label: string;
  /** Set on steps the user may go back to. */
  href?: string;
  /** Shown instead of the number: "Skipped" steps stay in the bar so the count never changes. */
  skipped?: boolean;
  /** A done step that can't be reopened (for example the chosen member in a flow started from their profile). */
  locked?: boolean;
}

/**
 * Numbered steps of a flow. Steps before `current` show as done and go back when they have `href` (a page of a
 * multi-page flow) or when `onSelect` is given (steps inside one page).
 */
export function FlowStepper({
  steps,
  current,
  label = "Steps",
  onSelect,
}: {
  steps: readonly FlowStep[];
  current: string;
  label?: string;
  onSelect?: (id: string) => void;
}) {
  const currentIndex = Math.max(
    0,
    steps.findIndex((step) => step.id === current),
  );
  return (
    <nav aria-label={label} className="no-print">
      <ol className="flex flex-wrap items-center gap-x-1 gap-y-2 text-xs">
        {steps.map((step, index) => {
          const done = index < currentIndex && !step.skipped;
          const active = index === currentIndex;
          const marker = (
            <span
              className={cn(
                "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] font-bold",
                done && "border-[var(--color-success)] bg-[var(--color-success-bg)] text-[var(--color-success-text)]",
                active && "border-[var(--color-accent)] bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]",
                !done && !active && "border-[var(--color-border)] text-[var(--color-text-secondary)]",
              )}
            >
              {done ? <Check className="h-3 w-3" aria-hidden="true" /> : index + 1}
            </span>
          );
          const text = (
            <span
              className={cn(
                active ? "font-semibold text-[var(--color-text-primary)]" : "text-[var(--color-text-secondary)]",
              )}
            >
              {step.label}
              {step.skipped ? <span> · skipped</span> : null}
            </span>
          );
          return (
            <li key={step.id} aria-current={active ? "step" : undefined} className="inline-flex items-center gap-1">
              {done && onSelect && !step.locked ? (
                <button
                  type="button"
                  onClick={() => onSelect(step.id)}
                  className="inline-flex items-center gap-1.5 rounded-full px-1.5 py-1 hover:bg-[var(--color-bg-hover)]"
                >
                  {marker}
                  {text}
                  <span className="sr-only"> (done, go back)</span>
                </button>
              ) : done && step.href ? (
                <Link
                  href={step.href}
                  className="inline-flex items-center gap-1.5 rounded-full px-1.5 py-1 hover:bg-[var(--color-bg-hover)]"
                >
                  {marker}
                  {text}
                  <span className="sr-only"> (done)</span>
                </Link>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-1.5 py-1">
                  {marker}
                  {text}
                  {done ? <span className="sr-only"> (done)</span> : null}
                </span>
              )}
              {index < steps.length - 1 ? (
                <span aria-hidden="true" className="mx-0.5 h-px w-4 bg-[var(--color-border)] sm:w-6" />
              ) : null}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
