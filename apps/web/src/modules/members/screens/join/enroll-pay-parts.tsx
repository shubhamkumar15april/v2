"use client";

// Small pieces the Enroll and pay steps share: the button bar, choice cards and summary rows.
import React from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { stepLabel, type EnrollStepId } from "./enroll-pay-model";

export function SummaryRow({ term, value, strong }: { term: string; value: React.ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-[var(--color-border)] py-2 last:border-b-0">
      <dt className="text-[var(--color-text-secondary)]">{term}</dt>
      <dd
        className={
          strong
            ? "text-right text-base font-semibold text-[var(--color-text-primary)] tabular-nums"
            : "text-right font-medium text-[var(--color-text-primary)] tabular-nums"
        }
      >
        {value}
      </dd>
    </div>
  );
}

export function ChoiceCard({
  name,
  value,
  checked,
  onChange,
  title,
  detail,
}: {
  name: string;
  value: string;
  checked: boolean;
  onChange: () => void;
  title: string;
  detail: string;
}) {
  return (
    <label
      className={
        checked
          ? "flex cursor-pointer items-start gap-3 rounded-xl border border-[var(--color-accent-text)] bg-[var(--color-accent-soft)] p-4"
          : "flex cursor-pointer items-start gap-3 rounded-xl border border-[var(--color-border)] p-4 hover:bg-[var(--color-bg-subtle)]"
      }
    >
      <input type="radio" name={name} value={value} checked={checked} onChange={onChange} className="mt-1" />
      <span>
        <span className="block text-sm font-semibold text-[var(--color-text-primary)]">{title}</span>
        <span className="block text-xs text-[var(--color-text-secondary)]">{detail}</span>
      </span>
    </label>
  );
}

/**
 * The same bar on every step, kept in reach at the bottom of the window from tablet size up: Back on the left; Cancel, an early Save where one makes sense, and the main button
 * (Continue, or the final Save) on the right. The main button is the form's only submit button, so Enter never saves early.
 */
export function StepActions({
  onBack,
  onCancel,
  save,
  children,
  busy = false,
}: {
  onBack?: () => void;
  onCancel: () => void;
  save?: { label: string; onClick: (form: HTMLFormElement | null) => void; disabled?: boolean };
  children: React.ReactNode;
  busy?: boolean;
}) {
  return (
    <div className="-mx-5 -mb-5 flex flex-wrap items-center justify-between gap-2 rounded-b-2xl border-t border-[var(--color-border)] bg-[var(--color-bg-surface)] px-5 py-3.5 sm:sticky sm:bottom-20 sm:z-10 lg:bottom-0">
      {onBack ? (
        <Button type="button" variant="secondary" onClick={onBack} disabled={busy}>
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back</span>
        </Button>
      ) : (
        <span />
      )}
      <div className="flex flex-wrap justify-end gap-2 max-sm:flex-1">
        <Button type="button" variant="ghost" allowOffline onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        {save ? (
          <Button
            type="button"
            variant="secondary"
            disabled={busy || save.disabled}
            onClick={(e) => save.onClick(e.currentTarget.form)}
          >
            {save.label}
          </Button>
        ) : null}
        {children}
      </div>
    </div>
  );
}

export function NextButton({ to, disabled }: { to: EnrollStepId; disabled?: boolean }) {
  return (
    <Button type="submit" disabled={disabled}>
      <span>Continue to {stepLabel(to)}</span>
      <ArrowRight className="h-4 w-4" aria-hidden="true" />
    </Button>
  );
}
