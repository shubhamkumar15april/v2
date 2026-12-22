"use client";

import React, { useId, useState } from "react";
import { Button } from "@/shared/ui/button";
import { formatMoneyMinor } from "@/shared/lib/format";

/** The fields a new plan version carries (`POST /plans/{id}/versions`). Currency stays the plan's. */
export interface PlanVersionDraft {
  priceMinor: number;
  durationDays: number;
  freezeAllowed: boolean;
  maxFreezeDays: number;
  effectiveFrom: string;
}

export interface PlanVersionBase {
  versionNo: number;
  priceMinor: number;
  currency: string;
  durationDays: number;
  freezeAllowed: boolean;
  maxFreezeDays: number;
}

/** The server's limits for duration and freeze days (`server/features/catalog.ts` `newPlanVersion`). */
const MAX_DAYS = 36600;

/**
 * Checks the editor's text fields and returns the draft, or the first problem in plain words. Prices are typed in
 * major units with at most two decimals; nothing is sent when nothing changed.
 */
export function readPlanVersionDraft(
  fields: { price: string; durationDays: string; maxFreezeDays: string; effectiveFrom: string },
  base: PlanVersionBase,
): { draft: PlanVersionDraft } | { error: string } {
  const price = fields.price.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(price)) return { error: "Enter the price as a number with at most two decimals." };
  const priceMinor = Math.round(Number(price) * 100);
  if (!Number.isSafeInteger(priceMinor)) return { error: "Enter the price as a number with at most two decimals." };
  const durationDays = Number(fields.durationDays);
  if (!Number.isInteger(durationDays) || durationDays < 1 || durationDays > MAX_DAYS) {
    return { error: `Duration must be a whole number of days between 1 and ${MAX_DAYS}.` };
  }
  const maxFreezeDays = Number(fields.maxFreezeDays);
  if (!Number.isInteger(maxFreezeDays) || maxFreezeDays < 0 || maxFreezeDays > MAX_DAYS) {
    return { error: `Max freeze days must be a whole number between 0 and ${MAX_DAYS}.` };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fields.effectiveFrom)) return { error: "Choose the date the new version starts." };
  const draft: PlanVersionDraft = {
    priceMinor,
    durationDays,
    freezeAllowed: maxFreezeDays > 0,
    maxFreezeDays,
    effectiveFrom: fields.effectiveFrom,
  };
  if (
    draft.priceMinor === base.priceMinor &&
    draft.durationDays === base.durationDays &&
    draft.maxFreezeDays === (base.freezeAllowed ? base.maxFreezeDays : 0)
  ) {
    return { error: `Nothing changed from v${base.versionNo}. Change the price, duration or freeze days.` };
  }
  return { draft };
}

/**
 * "New version" for a plan: a form prefilled with the current version. Saving appends a version; the versions
 * that exist (and the memberships and invoices that use them) are never edited.
 */
export function PlanVersionEditor({
  planName,
  current,
  defaultEffectiveFrom,
  onSave,
  onSaved,
}: {
  planName: string;
  current: PlanVersionBase;
  defaultEffectiveFrom: string;
  /** Creates the version; resolves on success, rejects with a user-facing `Error` message otherwise. */
  onSave: (draft: PlanVersionDraft) => Promise<void>;
  onSaved: (message: string) => void;
}) {
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [price, setPrice] = useState("");
  const [durationDays, setDurationDays] = useState("");
  const [maxFreezeDays, setMaxFreezeDays] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const start = () => {
    setPrice((current.priceMinor / 100).toFixed(2).replace(/\.00$/, ""));
    setDurationDays(String(current.durationDays));
    setMaxFreezeDays(String(current.freezeAllowed ? current.maxFreezeDays : 0));
    setEffectiveFrom(defaultEffectiveFrom);
    setError(null);
    setOpen(true);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const result = readPlanVersionDraft({ price, durationDays, maxFreezeDays, effectiveFrom }, current);
    if ("error" in result) {
      setError(result.error);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave(result.draft);
      setOpen(false);
      onSaved(
        `Created v${current.versionNo + 1} of ${planName} at ${formatMoneyMinor(result.draft.priceMinor, current.currency)}. Existing memberships and invoices keep v${current.versionNo} or earlier.`,
      );
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "Failed to create the new version.");
    } finally {
      setSaving(false);
    }
  };

  if (!open) {
    return (
      <Button type="button" variant="secondary" onClick={start}>
        New version
      </Button>
    );
  }

  const field = "min-h-11 w-full rounded-lg border border-[var(--color-border)] px-3 text-sm";
  const label = "mb-1 block text-xs font-medium text-[var(--color-text-secondary)]";
  return (
    <form onSubmit={submit} aria-label={`New version of ${planName}`} className="w-full space-y-3" noValidate>
      <p className="text-xs text-[var(--color-text-secondary)]">
        v{current.versionNo + 1} of {planName}. v{current.versionNo} stays as it is.
      </p>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label htmlFor={`${formId}-price`} className={label}>
            Price ({current.currency})
          </label>
          <input
            id={`${formId}-price`}
            inputMode="decimal"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            className={field}
          />
        </div>
        <div>
          <label htmlFor={`${formId}-days`} className={label}>
            Duration days
          </label>
          <input
            id={`${formId}-days`}
            type="number"
            min={1}
            max={MAX_DAYS}
            value={durationDays}
            onChange={(e) => setDurationDays(e.target.value)}
            className={field}
          />
        </div>
        <div>
          <label htmlFor={`${formId}-freeze`} className={label}>
            Max freeze days
          </label>
          <input
            id={`${formId}-freeze`}
            type="number"
            min={0}
            max={MAX_DAYS}
            value={maxFreezeDays}
            onChange={(e) => setMaxFreezeDays(e.target.value)}
            className={field}
          />
        </div>
        <div>
          <label htmlFor={`${formId}-from`} className={label}>
            Effective from
          </label>
          <input
            id={`${formId}-from`}
            type="date"
            value={effectiveFrom}
            onChange={(e) => setEffectiveFrom(e.target.value)}
            className={field}
          />
        </div>
      </div>
      {error ? (
        <p role="alert" className="text-xs text-[var(--color-danger-text)]">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={saving}>
          {saving ? "Saving…" : `Create v${current.versionNo + 1}`}
        </Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={saving}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
