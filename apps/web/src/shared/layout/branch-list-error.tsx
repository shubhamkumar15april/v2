"use client";

import React from "react";
import { Button } from "../ui/button";
import { useSession } from "../auth/session-context";

/** Said wherever the branch list is shown, when it could not be read: a missing list must not look like one branch. */
export function BranchListError({ className }: { className?: string }) {
  const { branchesStatus, refreshBranches } = useSession();
  if (branchesStatus !== "error") return null;
  return (
    <div role="alert" className={className}>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-2.5 text-xs">
        <span className="text-[var(--color-danger-text)]">Your branches could not be loaded.</span>
        <Button type="button" variant="secondary" size="sm" onClick={() => void refreshBranches()}>
          Try again<span className="sr-only">: branches</span>
        </Button>
      </div>
    </div>
  );
}
