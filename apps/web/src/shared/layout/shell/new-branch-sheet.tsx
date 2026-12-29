"use client";

import React, { useState } from "react";
import { useSession } from "../../auth/session-context";
import { Button } from "../../ui/button";
import { FormSheet } from "../../ui/form-sheet";

/** "New branch" from the branch menu: a name, and the app moves to the new branch. */
export function NewBranchSheet({
  open,
  onOpenChange,
  busy,
  setBusy,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const { switchBranch, createBranch } = useSession();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const created = await createBranch({ name: name.trim() });
      setName("");
      onOpenChange(false);
      await switchBranch(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create branch.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        setError(null);
        onOpenChange(next);
      }}
      title="New branch"
      description="The app switches to the new branch once it is created."
      error={error}
    >
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label htmlFor="new-branch-name" className="mb-1 block text-xs font-medium">
            Branch name
          </label>
          <input
            id="new-branch-name"
            required
            placeholder="e.g. Forge Downtown"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="field w-full"
          />
        </div>
        <Button type="submit" disabled={busy}>
          {busy ? "Creating…" : "Create and switch"}
        </Button>
      </form>
    </FormSheet>
  );
}
