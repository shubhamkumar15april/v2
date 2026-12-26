"use client";

import React from "react";
import { Building2, Check } from "lucide-react";
import { useSession } from "../auth/session-context";
import { branchCountsLine, useBranchCounts } from "../api/use-branch-counts";
import { cn } from "../lib/utils";

/** The branches in the open branch menu. The menu mounts this on opening, which is when the counts are read. */
export function BranchMenuList({
  disabled,
  onSelect,
}: {
  disabled: boolean;
  onSelect: (branch: { id: string; isCurrent: boolean }) => void;
}) {
  const { branches } = useSession();
  const counts = useBranchCounts();
  return (
    <div className="my-1.5 max-h-52 space-y-1 overflow-y-auto border-t border-[var(--color-border)] pt-1.5">
      {branches.map((b) => (
        <button
          key={b.id}
          type="button"
          disabled={disabled}
          onClick={() => onSelect(b)}
          className={cn(
            "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors",
            b.isCurrent
              ? "bg-[var(--color-accent-soft)] text-[var(--color-text-primary)]"
              : "hover:bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]",
          )}
        >
          <div className="flex min-w-0 items-center gap-2">
            <Building2 className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent-text)]" aria-hidden="true" />
            <div className="min-w-0">
              <p className="truncate font-semibold text-[var(--color-text-primary)]">
                {b.name}
                {b.closedAt ? <span className="font-normal text-[var(--color-text-secondary)]"> · Closed</span> : null}
              </p>
              <p className="text-[10px] text-[var(--color-text-secondary)] tabular-nums">
                {branchCountsLine(counts, b, "active")}
              </p>
            </div>
          </div>
          {b.isCurrent ? (
            <Check className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent-text)]" aria-hidden="true" />
          ) : null}
        </button>
      ))}
    </div>
  );
}
