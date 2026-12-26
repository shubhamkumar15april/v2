"use client";

import { useSession } from "@/shared/auth/session-context";
import { getBranchCounts, type BranchCounts } from "./branch-counts";
import { useApiRead, type ApiRead } from "./use-api-read";

/**
 * Members and staff per branch, read when the component showing them opens, and again when a branch is added there.
 * Off for roles that do not get them.
 */
export function useBranchCounts(): ApiRead<Map<string, BranchCounts>> {
  const { user, branches } = useSession();
  const desk = user?.role === "owner" || user?.role === "manager" || user?.role === "reception";
  return useApiRead(
    desk && branches.length > 0 ? `branch-counts:${branches.length}` : null,
    getBranchCounts,
    "Member and staff counts could not be loaded.",
  );
}

/** One branch's line under its name: the counts once they are in, then the currency. Never a zero that is not real. */
export function branchCountsLine(
  counts: Pick<ApiRead<Map<string, BranchCounts>>, "data" | "loading" | "error">,
  branch: { id: string; currency: string },
  memberLabel: string,
): string {
  if (counts.loading) return `Loading counts… · ${branch.currency}`;
  if (counts.error) return `Counts not available · ${branch.currency}`;
  const own = counts.data?.get(branch.id);
  return own ? `${own.activeMembers} ${memberLabel} · ${own.staffCount} staff · ${branch.currency}` : branch.currency;
}
