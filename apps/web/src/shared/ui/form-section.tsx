"use client";

import React, { useId, useState } from "react";
import { Plus } from "lucide-react";

/**
 * One titled group of fields in a longer form. The title sits beside the fields when there is room and above them when
 * there is not; the fields take one, two or four columns, so every section of a form lines up. Give a field that needs
 * more room `FORM_WIDE` (half of a wide form, all of a narrow one).
 */
export function FormSection({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  const id = useId();
  return (
    <div
      role="group"
      aria-labelledby={id}
      className="grid gap-3 border-t border-[var(--color-border)] pt-5 first:border-t-0 first:pt-0 @4xl:grid-cols-[13rem_minmax(0,1fr)] @4xl:gap-8"
    >
      <div>
        <h3 id={id} className="text-sm font-semibold text-[var(--color-text-primary)]">
          {title}
        </h3>
        {hint ? <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">{hint}</p> : null}
      </div>
      <div className="grid content-start gap-4 @lg:grid-cols-2 @7xl:grid-cols-4">{children}</div>
    </div>
  );
}

/** For a field in a `FormSection` that needs a longer line, such as an address or notes. */
export const FORM_WIDE = "@lg:col-span-2";

/**
 * A `FormSection` that starts as one line with "Add". Once it holds something it stays open, so a value (or the
 * browser's message about one) is never out of sight.
 */
export function OptionalSection({
  title,
  hint,
  filled = false,
  children,
}: {
  title: string;
  hint?: string;
  filled?: boolean;
  children: React.ReactNode;
}) {
  const id = useId();
  const [opened, setOpened] = useState(false);
  const open = opened || filled;
  return (
    <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/40">
      <div className="flex items-center justify-between gap-3 px-4 py-2.5">
        <div className="min-w-0">
          <h4 id={id} className="text-sm font-medium text-[var(--color-text-primary)]">
            {title}
          </h4>
          {hint ? <p className="text-xs text-[var(--color-text-secondary)]">{hint}</p> : null}
        </div>
        {filled ? (
          <span className="shrink-0 text-xs text-[var(--color-success-text)]">Added</span>
        ) : (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={`${id}-fields`}
            aria-label={open ? `Hide ${title}` : `Add ${title}`}
            onClick={() => setOpened((was) => !was)}
            className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3 text-xs font-medium hover:bg-[var(--color-bg-hover)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent-text)] sm:min-h-8"
          >
            {open ? null : <Plus className="h-3.5 w-3.5" aria-hidden="true" />}
            {open ? "Hide" : "Add"}
          </button>
        )}
      </div>
      <div
        id={`${id}-fields`}
        role="group"
        aria-labelledby={id}
        hidden={!open}
        className={open ? "grid gap-4 px-4 pt-1 pb-4 @lg:grid-cols-2" : undefined}
      >
        {children}
      </div>
    </div>
  );
}
