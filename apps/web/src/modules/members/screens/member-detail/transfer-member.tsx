"use client";

// WF-15 (owner): moves the member, and what is left of their plan, to another open branch.
import React, { useState } from "react";
import { Button } from "@/shared/ui/button";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { RequiredMark } from "@/shared/ui/required-mark";
import { useSession } from "@/shared/auth/session-context";

const field = "field w-full";

export function TransferMemberControls({
  memberName,
  busy = false,
  onTransfer,
}: {
  memberName: string;
  busy?: boolean;
  onTransfer: (input: { branchId: string; reason: string }) => Promise<void>;
}) {
  const { branches } = useSession();
  const targets = branches.filter((b) => !b.isCurrent && !b.closedAt);
  const [open, setOpen] = useState(false);
  const [branchId, setBranchId] = useState("");
  const [reason, setReason] = useState("");
  if (targets.length === 0) return null;
  const target = targets.find((b) => b.id === branchId);
  const why = reason.trim();
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border)] pt-3 text-sm">
      <p className="text-[var(--color-text-secondary)]">Will this member train at another branch from now on?</p>
      <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => setOpen(true)}>
        Move to another branch
      </Button>
      {open ? (
        <ConfirmDialog
          open
          onOpenChange={setOpen}
          title="Move to another branch"
          description={`Move ${memberName} and the days left on their plan. Nothing is charged.`}
          consequence="They get a new member ID there. Invoices, payments, visits, health details and message choices stay here, and future class bookings here are cancelled. Automatic renewal starts switched off."
          confirmLabel="Move member"
          confirmDisabled={!target || !why}
          destructive={false}
          onConfirm={async () => {
            await onTransfer({ branchId, reason: why });
            setOpen(false);
          }}
        >
          <div className="space-y-3">
            <div>
              <label htmlFor="transfer-branch" className="mb-1 block text-xs font-medium">
                New branch <RequiredMark />
              </label>
              <select
                id="transfer-branch"
                required
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
                className={field}
              >
                <option value="">Choose a branch</option>
                {targets.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="transfer-reason" className="mb-1 block text-xs font-medium">
                Reason for moving <RequiredMark />
              </label>
              <textarea
                id="transfer-reason"
                required
                rows={2}
                maxLength={300}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className={field}
              />
            </div>
          </div>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
