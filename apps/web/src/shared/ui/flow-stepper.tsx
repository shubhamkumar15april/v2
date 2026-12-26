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

const stepClass = "inline-flex min-h-11 items-center gap-2.5 sm:min-h-9";

/**
 * Numbered steps of a flow. Steps before `current` show as done and go back when they have `href` (a page of a
 * multi-page flow) or when `onSelect` is given (steps inside one page). On a phone the numbers give way to a thin
 * progress bar with the step names under it.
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
    <nav
      aria-label={label}
      className="no-print sm:rounded-2xl sm:bg-[var(--color-bg-surface)] sm:shadow-sm sm:border sm:border-[var(--color-border)] sm:px-5 sm:py-3"
    >
      <div aria-hidden="true" className="flex items-center gap-3 sm:hidden">
        <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--color-bg-hover)]">
          <span
            className="block h-full rounded-full bg-[var(--color-accent)]"
            style={{ width: `${((currentIndex + 1) / steps.length) * 100}%` }}
          />
        </span>
        <span className="text-xs text-[var(--color-text-secondary)] tabular-nums">
          Step {currentIndex + 1}/{steps.length}
        </span>
      </div>
      <ol className="flex flex-wrap items-center gap-x-1.5 text-xs sm:flex-nowrap sm:gap-x-4 sm:text-sm">
        {steps.map((step, index) => {
          const done = index < currentIndex && !step.skipped;
          const active = index === currentIndex;
          const last = index === steps.length - 1;
          const marker = (
            <span
              className={cn(
                "hidden h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-semibold sm:flex",
                done && "border-[var(--color-success)] bg-[var(--color-success-bg)] text-[var(--color-success-text)]",
                active &&
                  "border-[var(--color-accent)] bg-[var(--color-accent)] text-[var(--color-accent-ink)] ring-4 ring-[var(--color-accent-text)]/20",
                !done && !active && "border-[var(--color-border-strong)] text-[var(--color-text-secondary)]",
              )}
            >
              {done ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : index + 1}
            </span>
          );
          const text = (
            <span
              className={cn(
                "whitespace-nowrap",
                active ? "font-semibold text-[var(--color-text-primary)]" : "text-[var(--color-text-secondary)]",
              )}
            >
              {step.label}
              {step.skipped ? <span> · skipped</span> : null}
            </span>
          );
          return (
            <li
              key={step.id}
              aria-current={active ? "step" : undefined}
              className={cn("inline-flex items-center gap-1.5 sm:gap-4", !last && "sm:flex-1")}
            >
              {done && onSelect && !step.locked ? (
                <button
                  type="button"
                  onClick={() => onSelect(step.id)}
                  className={cn(stepClass, "rounded-full hover:underline")}
                >
                  {marker}
                  {text}
                  <span className="sr-only"> (done, go back)</span>
                </button>
              ) : done && step.href ? (
                <Link href={step.href} className={cn(stepClass, "rounded-full hover:underline")}>
                  {marker}
                  {text}
                  <span className="sr-only"> (done)</span>
                </Link>
              ) : (
                <span className={stepClass}>
                  {marker}
                  {text}
                  {done ? <span className="sr-only"> (done)</span> : null}
                </span>
              )}
              {!last ? (
                <span
                  aria-hidden="true"
                  className="h-1 w-1 rounded-full bg-[var(--color-border-strong)] sm:h-px sm:w-auto sm:min-w-4 sm:flex-1 sm:rounded-none sm:bg-[var(--color-border)]"
                />
              ) : null}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
