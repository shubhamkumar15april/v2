"use client";

import React, { useState } from "react";
import { ChevronDown, Plus } from "lucide-react";
import { useSession } from "../../auth/session-context";
import { isDemoMode } from "../../config/mode";
import { cn } from "../../lib/utils";
import { BranchListError } from "../branch-list-error";
import { BranchMenuList } from "../branch-menu-list";

/** Desktop header, left: the workspace (branch) selector, with branch switching and, for owners, "New branch". */
export function WorkspaceMenu({
  open,
  onToggle,
  onClose,
  workspaceName,
  activeMembersCount,
  online,
  role,
  branchSubmitting,
  setBranchSubmitting,
}: {
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  workspaceName: string;
  activeMembersCount: number | null;
  online: boolean;
  role: string | null;
  branchSubmitting: boolean;
  setBranchSubmitting: (busy: boolean) => void;
}) {
  const demo = isDemoMode();
  const { branches, switchBranch, createBranch } = useSession();
  const [newBranchOpen, setNewBranchOpen] = useState(false);
  const [newBranchName, setNewBranchName] = useState("");
  const [branchError, setBranchError] = useState<string | null>(null);

  return (
    <div className="relative flex min-w-0 items-center gap-2">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={onToggle}
        className="flex min-w-0 items-center gap-2 rounded-xl border border-transparent px-2 py-1 text-left transition-colors hover:border-[var(--color-border)] hover:bg-[var(--color-bg-subtle)]"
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
              {activeMembersCount !== null ? `${activeMembersCount} active` : "Active workspace"}
              {!demo && branches.length > 1 ? ` · ${branches.length} branches` : ""}
            </span>
          </p>
        </div>
      </button>

      {open ? (
        <div className="absolute top-full left-0 z-50 mt-2 max-h-[calc(100vh-5rem)] w-80 overflow-y-auto rounded-2xl border border-[var(--color-border-strong)] glass-popover p-2.5">
          <div className="flex items-center justify-between px-2 py-1.5">
            <div>
              <p className="text-xs font-semibold text-[var(--color-text-primary)]">
                {demo ? workspaceName : "Gym Branches"}
              </p>
              <p className="text-[11px] text-[var(--color-text-secondary)]">
                {demo
                  ? "Demo sandbox workspace"
                  : branches.length > 0
                    ? `${branches.length} accessible ${branches.length === 1 ? "location" : "locations"}`
                    : "Your gym locations"}
              </p>
            </div>
            {!demo && role === "owner" ? (
              <button
                type="button"
                onClick={() => {
                  setNewBranchOpen((v) => !v);
                  setBranchError(null);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 py-1 text-[11px] font-semibold text-[var(--color-accent-text)] hover:border-[var(--color-border-strong)]"
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                <span>New branch</span>
              </button>
            ) : null}
          </div>

          {!demo && newBranchOpen && role === "owner" ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!newBranchName.trim()) return;
                setBranchSubmitting(true);
                setBranchError(null);
                try {
                  const created = await createBranch({ name: newBranchName.trim() });
                  setNewBranchName("");
                  setNewBranchOpen(false);
                  await switchBranch(created.id);
                } catch (err) {
                  setBranchError(err instanceof Error ? err.message : "Failed to create branch.");
                } finally {
                  setBranchSubmitting(false);
                }
              }}
              className="my-2 space-y-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-2.5"
            >
              <label
                htmlFor="new-branch-name"
                className="block text-[11px] font-medium text-[var(--color-text-secondary)]"
              >
                Create &amp; switch to branch
              </label>
              <div className="flex gap-1.5">
                <input
                  id="new-branch-name"
                  required
                  placeholder="e.g. Forge Downtown"
                  value={newBranchName}
                  onChange={(e) => setNewBranchName(e.target.value)}
                  className="field field-sm min-w-0 flex-1"
                />
                <button
                  type="submit"
                  disabled={branchSubmitting}
                  className="h-8 rounded-lg bg-[var(--color-accent)] px-2.5 text-xs font-semibold text-[var(--color-accent-ink)] disabled:opacity-50"
                >
                  {branchSubmitting ? "..." : "Add"}
                </button>
              </div>
              {branchError ? <p className="text-[11px] text-[var(--color-danger-text)]">{branchError}</p> : null}
            </form>
          ) : null}

          {!demo ? <BranchListError className="my-1.5" /> : null}
          {!demo && branches.length > 0 ? (
            <BranchMenuList
              disabled={branchSubmitting}
              onSelect={async (b) => {
                if (b.isCurrent) {
                  onClose();
                  return;
                }
                setBranchSubmitting(true);
                try {
                  await switchBranch(b.id);
                } finally {
                  setBranchSubmitting(false);
                }
              }}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
