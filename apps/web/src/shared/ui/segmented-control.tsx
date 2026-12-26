import React from "react";
import { cn } from "../lib/utils";

/**
 * One choice of a few, shown side by side ("Week | Agenda | Day"). `solid` fills the chosen one with the main button
 * colour, for a filter; the default lifts it off the track, for a view switch.
 */
export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
  solid = false,
  className,
}: {
  /** Names the group for screen readers. */
  label: string;
  value: T;
  options: readonly { value: T; label: React.ReactNode }[];
  onChange: (value: T) => void;
  solid?: boolean;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-lg border border-[var(--color-border)] p-0.5",
        solid ? "bg-[var(--color-bg-surface)]" : "bg-[var(--color-bg-subtle)]",
        className,
      )}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className={cn(
            "min-h-10 shrink-0 rounded-md px-3 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--color-accent-text)] sm:min-h-8",
            option.value !== value
              ? "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
              : solid
                ? "bg-[var(--color-accent)] text-[var(--color-accent-ink)]"
                : "bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] shadow-sm dark:bg-[var(--color-bg-hover)]",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
