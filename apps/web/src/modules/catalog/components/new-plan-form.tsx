"use client";

import React, { useState } from "react";
import { Button } from "@/shared/ui/button";
import { RequiredMark } from "@/shared/ui/required-mark";
import { WholeNumberInput } from "@/shared/ui/whole-number-input";
import { readPlanTerms, type PlanTerms } from "../lib/plan-draft";

export interface NewPlanDraft extends PlanTerms {
  name: string;
  description: string;
}

const EMPTY = { name: "", description: "", durationDays: "", price: "", maxFreezeDays: "0" };

const field = "field w-full";
const label = "mb-1 block text-xs font-medium text-[var(--color-text-secondary)]";

/** The owner's "New plan" form. The duration is always typed as a number of days; nothing is assumed. */
export function NewPlanForm({
  currency,
  onCreate,
}: {
  currency: string;
  /** Creates the plan; answers the problem to show, or null once it is saved. */
  onCreate: (draft: NewPlanDraft) => Promise<string | null>;
}) {
  const [draft, setDraft] = useState(EMPTY);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<typeof EMPTY>) => setDraft((current) => ({ ...current, ...patch }));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const read = readPlanTerms(draft, currency);
    if ("error" in read) {
      setProblem(read.error);
      return;
    }
    setProblem(null);
    setSaving(true);
    try {
      const failed = await onCreate({
        ...read.terms,
        name: draft.name.trim(),
        description: draft.description.trim(),
      });
      setProblem(failed);
      if (!failed) setDraft(EMPTY);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        <div className="col-span-2">
          <label htmlFor="plan-name" className={label}>
            Plan name
            <RequiredMark />
          </label>
          <input
            id="plan-name"
            required
            autoComplete="off"
            value={draft.name}
            onChange={(e) => set({ name: e.target.value })}
            placeholder="e.g. Pro Monthly"
            className={field}
          />
        </div>
        <div className="col-span-2">
          <label htmlFor="plan-desc" className={label}>
            Plan description
          </label>
          <input
            id="plan-desc"
            autoComplete="off"
            maxLength={1000}
            value={draft.description}
            onChange={(e) => set({ description: e.target.value })}
            placeholder="What the member gets"
            className={field}
          />
        </div>
        <div>
          <label htmlFor="plan-days" className={label}>
            Duration days
            <RequiredMark />
          </label>
          <WholeNumberInput
            id="plan-days"
            required
            unit="days"
            placeholder="e.g. 30"
            value={draft.durationDays}
            onValueChange={(durationDays) => set({ durationDays })}
            className={field}
          />
        </div>
        <div>
          <label htmlFor="plan-price" className={label}>
            Price ({currency})
            <RequiredMark />
          </label>
          <input
            id="plan-price"
            required
            inputMode="decimal"
            autoComplete="off"
            placeholder="e.g. 3000"
            value={draft.price}
            onChange={(e) => set({ price: e.target.value })}
            className={field}
          />
        </div>
        <div>
          <label htmlFor="plan-freeze" className={label}>
            Max freeze days
            <RequiredMark />
          </label>
          <WholeNumberInput
            id="plan-freeze"
            required
            unit="days"
            aria-describedby="plan-freeze-hint"
            value={draft.maxFreezeDays}
            onValueChange={(maxFreezeDays) => set({ maxFreezeDays })}
            className={field}
          />
          <p id="plan-freeze-hint" className="mt-1 text-xs text-[var(--color-text-secondary)]">
            0 means the plan can&apos;t be frozen.
          </p>
        </div>
      </div>
      {problem ? (
        <p role="alert" className="text-sm text-[var(--color-danger-text)]">
          {problem}
        </p>
      ) : null}
      <Button type="submit" className="w-full" loading={saving}>
        Create
      </Button>
    </form>
  );
}
