"use client";

import { useCan } from "@/shared/auth/access";
import React, { useRef, useState } from "react";
import { ChevronDown, Plus, RotateCw } from "lucide-react";
import { useSession } from "../../auth/session-context";
import { isDemoMode } from "../../config/mode";
import { cn } from "../../lib/utils";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "../../ui/menu";
import { BranchMenuList } from "../branch-menu-list";
import { NewBranchSheet } from "./new-branch-sheet";

/** Desktop header, left: the workspace (branch) selector, with branch switching and, for owners, "New branch". */
export function WorkspaceMenu({
  onOpenChange,
  workspaceName,
  activeMembersCount,
  online,
  branchSubmitting,
  setBranchSubmitting,
}: {
  onOpenChange: (open: boolean) => void;
  workspaceName: string;
  activeMembersCount: number | null;
  online: boolean;
  branchSubmitting: boolean;
  setBranchSubmitting: (busy: boolean) => void;
}) {
  const demo = isDemoMode();
  const canAddBranch = useCan()("branches.create") && !demo;
  const { branches, branchesStatus, refreshBranches, switchBranch } = useSession();
  const [newBranchOpen, setNewBranchOpen] = useState(false);
  const wantsNewBranch = useRef(false);

  const onSelect = async (branchId: string) => {
    if (branches.find((b) => b.id === branchId)?.isCurrent) return;
    setBranchSubmitting(true);
    try {
      await switchBranch(branchId);
    } finally {
      setBranchSubmitting(false);
    }
  };

  return (
    <div className="flex min-w-0 items-center gap-2">
      <Menu onOpenChange={onOpenChange}>
        <MenuTrigger>
          <button
            type="button"
            className="flex min-w-0 items-center gap-2 rounded-xl border border-transparent px-2 py-1 text-left transition-colors hover:border-[var(--color-border)] hover:bg-[var(--color-bg-subtle)] data-[state=open]:border-[var(--color-border)] data-[state=open]:bg-[var(--color-bg-subtle)]"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-sm font-semibold text-[var(--color-text-primary)]">{workspaceName}</span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--color-text-secondary)]" aria-hidden="true" />
              </div>
              <p className="flex items-center gap-1.5 text-[11px] text-[var(--color-text-secondary)]">
                <span
                  className={cn(
                    "h-1.5 w-1.5 rounded-full",
                    online ? "bg-[var(--color-success)]" : "bg-[var(--color-danger)]",
                  )}
                  aria-hidden="true"
                />
                <span className="tabular-nums">
                  {activeMembersCount !== null
                    ? `${activeMembersCount} active ${activeMembersCount === 1 ? "member" : "members"}`
                    : "Current branch"}
                  {!demo && branches.length > 1 ? ` · ${branches.length} branches` : ""}
                </span>
              </p>
            </div>
          </button>
        </MenuTrigger>
        <MenuContent
          className="w-80"
          // The form opens once the menu has given the focus back, so closing the form returns to the same button.
          onCloseAutoFocus={() => {
            if (wantsNewBranch.current) setNewBranchOpen(true);
            wantsNewBranch.current = false;
          }}
        >
          <div className="px-2 py-1.5">
            <p className="text-xs font-semibold">{demo ? workspaceName : "Gym branches"}</p>
            <p className="text-[11px] text-[var(--color-text-secondary)]">
              {demo
                ? "Demo sandbox workspace"
                : branches.length > 0
                  ? `${branches.length} accessible ${branches.length === 1 ? "location" : "locations"}`
                  : "Your gym locations"}
            </p>
          </div>

          {!demo && branchesStatus === "error" ? (
            <>
              <p role="alert" className="px-2.5 py-1.5 text-xs text-[var(--color-danger-text)]">
                Your branches could not be loaded.
              </p>
              <MenuItem
                onSelect={(e) => {
                  e.preventDefault();
                  void refreshBranches();
                }}
              >
                <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                Try again
              </MenuItem>
            </>
          ) : null}
          {!demo && branches.length > 0 ? (
            <BranchMenuList disabled={branchSubmitting} onSelect={(id) => void onSelect(id)} />
          ) : null}

          {canAddBranch ? (
            <>
              <MenuSeparator />
              <MenuItem
                onSelect={() => {
                  wantsNewBranch.current = true;
                }}
              >
                <Plus className="h-3.5 w-3.5 text-[var(--color-accent-text)]" aria-hidden="true" />
                New branch
              </MenuItem>
            </>
          ) : null}
        </MenuContent>
      </Menu>
      {canAddBranch ? (
        <NewBranchSheet
          open={newBranchOpen}
          onOpenChange={setNewBranchOpen}
          busy={branchSubmitting}
          setBusy={setBranchSubmitting}
        />
      ) : null}
    </div>
  );
}
