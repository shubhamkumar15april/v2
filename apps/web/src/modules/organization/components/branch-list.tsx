"use client";

import React from "react";
import { useSession } from "@/shared/auth/session-context";
import { branchCountsLine, useBranchCounts } from "@/shared/api/use-branch-counts";
import { BranchListError } from "@/shared/layout/branch-list-error";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";

/** Settings › Branches: every branch the user may open, with the member and staff counts read when the list shows. */
export function BranchList({ busy, onSwitch }: { busy: boolean; onSwitch: (branchId: string) => void }) {
  const { branches } = useSession();
  const counts = useBranchCounts();
  return (
    <div className="space-y-2">
      <BranchListError />
      {branches.map((b) => (
        <div
          key={b.id}
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/70 px-3.5 py-2.5"
        >
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-semibold text-[var(--color-text-primary)]">{b.name}</p>
              {b.isCurrent ? <StatusBadge tone="active" label="Current" /> : null}
              {b.closedAt ? <StatusBadge tone="neutral" label="Closed" /> : null}
            </div>
            <p className="mt-0.5 text-xs text-[var(--color-text-secondary)] tabular-nums">
              {branchCountsLine(counts, b, "active members")}
            </p>
          </div>
          {!b.isCurrent ? (
            <Button type="button" variant="secondary" disabled={busy} onClick={() => onSwitch(b.id)}>
              Switch to branch
            </Button>
          ) : null}
        </div>
      ))}
    </div>
  );
}
