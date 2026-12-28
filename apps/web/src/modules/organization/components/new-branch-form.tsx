"use client";

import React, { useState } from "react";
import { Plus } from "lucide-react";
import { useSession } from "@/shared/auth/session-context";
import { Button } from "@/shared/ui/button";
import { Card, CardTitle } from "@/shared/ui/card";
import { Notice, fieldClass } from "@/shared/ui/notice";
import { CurrencySelect, TimeZoneSelect } from "@/shared/ui/region-selects";
import { RequiredMark } from "@/shared/ui/required-mark";

/** Adds a branch. It starts with the current branch's gym rules and every Owner on its staff. */
export function NewBranchForm({ onCreated }: { onCreated: (message: string) => Promise<void> }) {
  const { createBranch, branchTimeZone, branchCurrency } = useSession();
  const [name, setName] = useState("");
  const [timeZone, setTimeZone] = useState(branchTimeZone ?? "");
  const [currency, setCurrency] = useState(branchCurrency ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const branch = await createBranch({ name, timeZone, currency });
      setName("");
      await onCreated(`Added "${branch.name}". Set its address, UPI ID and staff next.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to add the branch.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <form onSubmit={(e) => void submit(e)} className="space-y-3">
        <CardTitle>Add a branch</CardTitle>
        <div className="grid gap-3 @xl:grid-cols-4">
          <div className="@xl:col-span-2">
            <label htmlFor="new-branch-page-name" className="mb-1 block text-xs font-medium">
              Branch name
              <RequiredMark />
            </label>
            <input
              id="new-branch-page-name"
              required
              maxLength={200}
              placeholder="e.g. Forge Downtown"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={fieldClass}
            />
          </div>
          <div>
            <label htmlFor="new-branch-page-zone" className="mb-1 block text-xs font-medium">
              Time zone
            </label>
            <TimeZoneSelect
              id="new-branch-page-zone"
              value={timeZone}
              onValueChange={setTimeZone}
              className={fieldClass}
            />
          </div>
          <div>
            <label htmlFor="new-branch-page-currency" className="mb-1 block text-xs font-medium">
              Currency
            </label>
            <CurrencySelect
              id="new-branch-page-currency"
              value={currency}
              onValueChange={setCurrency}
              className={fieldClass}
            />
          </div>
        </div>
        <Notice tone="error">{error}</Notice>
        <Button type="submit" loading={busy}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add branch
        </Button>
      </form>
    </Card>
  );
}
