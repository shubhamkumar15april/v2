"use client";

import React, { useEffect, useState } from "react";
import { listUsers, setUserBranches, type UserRow } from "@/modules/accounts";
import { useApiPages } from "@/shared/api/use-api-read";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { formatStatus } from "@/shared/lib/format";
import { Button } from "@/shared/ui/button";
import { Notice, fieldClass } from "@/shared/ui/notice";
import type { OwnerStepUpInput } from "@/shared/ui/owner-step-up-fields";
import { LoadMore, ReadSection } from "@/shared/ui/read-section";
import { StepUpPanel } from "@/shared/ui/step-up-panel";
import type { ManagedBranch } from "../api/branches";

/** Who may work in the branch. Changing it takes the Owner's own password, as in Staff accounts. */
export function BranchStaff({ branch, onChanged }: { branch: ManagedBranch; onChanged: () => Promise<void> }) {
  const { apiFetch } = useSession();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState<UserRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);

  const read = useApiPages(
    `branch-staff:${query}`,
    (fetchApi, cursor) => listUsers(fetchApi, { limit: 100, allBranches: true, q: query, cursor }),
    "Staff accounts could not be loaded.",
    { keepPrevious: true },
  );
  // Members' own portal logins are accounts too; they are not staff.
  const staff = read.items.filter((user) => user.role !== "member");
  const has = (user: UserRow) => user.branchIds.includes(branch.id);

  const confirm = async (user: UserRow, stepUp: OwnerStepUpInput) => {
    setError(null);
    setSaved(null);
    const removing = has(user);
    const next = removing ? user.branchIds.filter((id) => id !== branch.id) : [...user.branchIds, branch.id];
    try {
      await setUserBranches(apiFetch, user, next, stepUp);
      setPending(null);
      setSaved(`${user.displayName} ${removing ? "can no longer work" : "can now work"} in ${branch.name}.`);
      await Promise.all([read.reload(), onChanged()]);
    } catch (cause) {
      setError(cause instanceof ApiProblemError ? cause.message : "Failed to change who can work here.");
    }
  };

  return (
    <div className="space-y-3">
      <input
        type="search"
        aria-label="Search staff by name or email"
        placeholder="Search by name or email"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className={fieldClass}
      />
      <Notice tone="error">{error}</Notice>
      <Notice tone="success">{saved}</Notice>
      {pending ? (
        <StepUpPanel
          key={pending.id}
          idPrefix={`branch-${branch.id}-staff`}
          title={
            has(pending)
              ? `Remove ${pending.displayName} from ${branch.name}`
              : `Give ${pending.displayName} access to ${branch.name}`
          }
          description={
            has(pending)
              ? "They lose access to this branch straight away and keep their other branches. Confirm with your own password."
              : "They can switch to this branch and work there with their current role. Confirm with your own password."
          }
          confirmLabel={has(pending) ? "Remove access" : "Give access"}
          onConfirm={(stepUp) => confirm(pending, stepUp)}
          onCancel={() => setPending(null)}
        />
      ) : null}
      <ReadSection read={read} label="staff accounts">
        {() => (
          <div className="space-y-3">
            {staff.length === 0 ? (
              <p className="text-sm text-[var(--color-text-secondary)]">
                {read.hasMore ? "No staff among the accounts loaded so far." : "No staff accounts match."}
              </p>
            ) : (
              <ul className="divide-y divide-[var(--color-border)]">
                {staff.map((user) => (
                  <li key={user.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[var(--color-text-primary)]">{user.displayName}</p>
                      <p className="text-xs break-all text-[var(--color-text-secondary)]">
                        {formatStatus(user.role)} · {user.email}
                        {user.status === "active" ? "" : ` · ${formatStatus(user.status)}`}
                      </p>
                    </div>
                    {user.role === "owner" ? (
                      <p className="text-xs text-[var(--color-text-secondary)]">Owners can open every branch</p>
                    ) : has(user) && user.branchIds.length === 1 ? (
                      <p className="text-xs text-[var(--color-text-secondary)]">Works only here</p>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        aria-label={`${has(user) ? "Remove access for" : "Give access to"} ${user.displayName}`}
                        onClick={() => {
                          setError(null);
                          setSaved(null);
                          setPending(user);
                        }}
                      >
                        {has(user) ? "Remove access" : "Give access"}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <LoadMore read={read} label="Load more accounts" />
          </div>
        )}
      </ReadSection>
    </div>
  );
}
