"use client";

import React from "react";
import { Building2, Check } from "lucide-react";
import { useSession } from "../auth/session-context";
import { branchCountsLine, useBranchCounts } from "../api/use-branch-counts";
import { MenuRadioGroup, MenuRadioItem } from "../ui/menu";

/** The branches in the open branch menu. The menu mounts this on opening, which is when the counts are read. */
export function BranchMenuList({ disabled, onSelect }: { disabled: boolean; onSelect: (branchId: string) => void }) {
  const { branches } = useSession();
  const counts = useBranchCounts();
  return (
    <MenuRadioGroup
      aria-label="Switch branch"
      value={branches.find((b) => b.isCurrent)?.id ?? ""}
      onValueChange={onSelect}
      className="my-1.5 space-y-1 border-t border-[var(--color-border)] pt-1.5"
    >
      {branches.map((b) => (
        <MenuRadioItem
          key={b.id}
          value={b.id}
          textValue={b.name}
          disabled={disabled}
          className="justify-between data-[state=checked]:bg-[var(--color-accent-soft)]"
        >
          <span className="flex min-w-0 items-center gap-2">
            <Building2 className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent-text)]" aria-hidden="true" />
            <span className="min-w-0">
              <span className="block truncate font-semibold text-[var(--color-text-primary)]">
                {b.name}
                {b.closedAt ? <span className="font-normal text-[var(--color-text-secondary)]"> · Closed</span> : null}
              </span>
              <span className="block text-[11px] font-normal text-[var(--color-text-secondary)] tabular-nums">
                {branchCountsLine(counts, b, "active")}
              </span>
            </span>
          </span>
          {b.isCurrent ? (
            <Check className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent-text)]" aria-hidden="true" />
          ) : null}
        </MenuRadioItem>
      ))}
    </MenuRadioGroup>
  );
}
