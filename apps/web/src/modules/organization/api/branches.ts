// Branch management for Owners: list, edit, close or reopen, change history and the all-branches comparison.
import type { components } from "@/generated/api-schema";
import type { ApiFetch } from "@/shared/auth/session-context";
import type { OwnerStepUpInput } from "@/shared/ui/owner-step-up-fields";

export type ManagedBranch = components["schemas"]["BranchSummaryDto"];
export type BranchHistoryItem = components["schemas"]["BranchHistoryItemDto"];
export type BranchHistoryPage = components["schemas"]["BranchHistoryPageDto"];
export type BranchOverview = components["schemas"]["BranchOverviewDto"];
export type BranchOverviewItem = components["schemas"]["BranchOverviewItemDto"];
export type BranchOverviewTotal = components["schemas"]["BranchOverviewTotalDto"];

export interface BranchFields {
  name: string;
  timeZone: string;
  currency: string;
  defaultCountryCode: string;
  financialYearStartMonth: number;
  address: string;
  upiVpa: string;
  upiPayeeName: string;
}

const branchPath = (id: string) => `/api/v1/branches/${encodeURIComponent(id)}`;

/** Every branch with its version (for If-Match) and its member and staff counts. */
export async function listManagedBranches(apiFetch: ApiFetch): Promise<ManagedBranch[]> {
  const { data } = await apiFetch<components["schemas"]["BranchListDto"]>("/api/v1/branches?counts=true");
  return data.items;
}

async function patchBranch(apiFetch: ApiFetch, branch: ManagedBranch, body: object): Promise<ManagedBranch> {
  const { data } = await apiFetch<ManagedBranch>(branchPath(branch.id), {
    method: "PATCH",
    ifMatch: branch.version,
    body,
  });
  return data;
}

/** Saves a branch's fields. A new UPI ID or payee name needs `stepUp`: it decides who receives the QR payments. */
export function updateBranch(
  apiFetch: ApiFetch,
  branch: ManagedBranch,
  fields: BranchFields,
  stepUp?: OwnerStepUpInput,
) {
  return patchBranch(apiFetch, branch, { ...fields, ...stepUp });
}

export function closeBranch(apiFetch: ApiFetch, branch: ManagedBranch, reason: string, stepUp: OwnerStepUpInput) {
  return patchBranch(apiFetch, branch, { closed: true, closeReason: reason, ...stepUp });
}

export function reopenBranch(apiFetch: ApiFetch, branch: ManagedBranch, stepUp: OwnerStepUpInput) {
  return patchBranch(apiFetch, branch, { closed: false, ...stepUp });
}

/** Who changed a branch and when, newest first. */
export async function listBranchHistory(
  apiFetch: ApiFetch,
  branchId: string,
  cursor: string | null,
): Promise<BranchHistoryPage> {
  const qs = new URLSearchParams({ limit: "20" });
  if (cursor) qs.set("cursor", cursor);
  const { data } = await apiFetch<BranchHistoryPage>(`${branchPath(branchId)}/history?${qs.toString()}`);
  return data;
}

/** Every branch side by side for a period, in each branch's own days and currency. */
export async function getBranchOverview(apiFetch: ApiFetch, period: string): Promise<BranchOverview> {
  const { data } = await apiFetch<BranchOverview>(`/api/v1/branches/overview?period=${encodeURIComponent(period)}`);
  return data;
}
