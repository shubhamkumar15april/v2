// Active members and staff per branch, for the branch menu and Settings › Branches. The shell's own branch list leaves
// them out, because it is read on every page load and does not show them.
import type { components } from "@/generated/api-schema";
import type { ApiFetch } from "@/shared/auth/session-context";

type BranchList = components["schemas"]["BranchListDto"];

export interface BranchCounts {
  activeMembers: number;
  staffCount: number;
}

/** GET /branches?counts=true: the counts by branch id (desk roles; the server leaves them out for anyone else). */
export async function getBranchCounts(apiFetch: ApiFetch): Promise<Map<string, BranchCounts>> {
  const { data } = await apiFetch<BranchList>("/api/v1/branches?counts=true");
  const counts = new Map<string, BranchCounts>();
  for (const { id, activeMembers, staffCount } of data.items) {
    if (activeMembers != null && staffCount != null) counts.set(id, { activeMembers, staffCount });
  }
  return counts;
}
