"use client";

import React, { useState } from "react";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { formatDate } from "@/shared/lib/format";
import { Button } from "@/shared/ui/button";
import { Notice, fieldClass } from "@/shared/ui/notice";
import { OwnerStepUpFields, ownerStepUp } from "@/shared/ui/owner-step-up-fields";
import { RequiredMark } from "@/shared/ui/required-mark";
import { closeBranch, reopenBranch, type ManagedBranch } from "../api/branches";

/** Closes an open branch or reopens a closed one. Both take the Owner's own password. */
export function BranchClosure({
  branch,
  lastOpen,
  onSaved,
}: {
  branch: ManagedBranch;
  /** The only branch still open, which the server refuses to close. */
  lastOpen: boolean;
  onSaved: (message: string) => Promise<void>;
}) {
  const { apiFetch } = useSession();
  const [reason, setReason] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const closed = branch.closedAt != null;
  const id = `branch-${branch.id}-closure`;

  if (!closed && lastOpen) {
    return (
      <p className="text-sm text-[var(--color-text-secondary)]">
        This is the only open branch. At least one branch must stay open, so add or reopen another one before closing
        it.
      </p>
    );
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !password) return;
    setBusy(true);
    setError(null);
    try {
      const stepUp = ownerStepUp(password, code);
      if (closed) await reopenBranch(apiFetch, branch, stepUp);
      else await closeBranch(apiFetch, branch, reason.trim(), stepUp);
      await onSaved(closed ? `"${branch.name}" is open again.` : `"${branch.name}" is closed. Its records are kept.`);
    } catch (cause) {
      setError(cause instanceof ApiProblemError ? cause.message : "Failed to save. Try again.");
    } finally {
      setPassword("");
      setCode("");
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3">
      {closed ? (
        <p className="text-sm text-[var(--color-text-secondary)]">
          Closed on {formatDate(branch.closedAt, branch.timeZone)}. Reopening lets this branch take sales, members,
          bookings and check-ins again.
        </p>
      ) : (
        <div className="space-y-1 text-sm text-[var(--color-text-secondary)]">
          <p>
            Closing stops new members, sales, memberships and renewals, enquiries, classes, bookings, imports and
            check-ins, including from door devices.
          </p>
          <p>
            Nothing is deleted. You can still read every record, take payments on existing invoices, refund, freeze or
            cancel memberships, and reopen the branch later. Memberships keep running until they end or you change them.
          </p>
          <p>
            A door device keeps its own list of who may enter. Forge stops recording its check-ins, but to keep the door
            shut, turn the device off or remove the access there.
          </p>
        </div>
      )}
      {closed ? null : (
        <div>
          <label htmlFor={`${id}-reason`} className="mb-1 block text-xs font-medium">
            Why is it closing? Kept in the branch history
            <RequiredMark />
          </label>
          <textarea
            id={`${id}-reason`}
            required
            rows={2}
            maxLength={300}
            disabled={busy}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className={fieldClass}
          />
        </div>
      )}
      <OwnerStepUpFields
        idPrefix={id}
        passwordLabel="Your current password"
        password={password}
        totp={code}
        onPasswordChange={setPassword}
        onTotpChange={setCode}
        disabled={busy}
      />
      <Notice tone="error">{error}</Notice>
      <Button
        type="submit"
        variant={closed ? "primary" : "danger"}
        loading={busy}
        disabled={!password || (!closed && !reason.trim())}
      >
        {closed ? "Reopen branch" : "Close branch"}
      </Button>
    </form>
  );
}
