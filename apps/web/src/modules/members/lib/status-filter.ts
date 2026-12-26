/** The directory's status filter: `?status=` in the address, and what the dropdown offers. */
export interface StatusOption {
  value: string;
  label: string;
  /** Read from the check-in history (GET /members/inactive), which only the desk may do. */
  deskOnly?: boolean;
}

export const CURRENT_STATUSES: readonly StatusOption[] = [
  { value: "all", label: "All statuses" },
  { value: "active", label: "Active" },
  { value: "scheduled", label: "Scheduled" },
];

export const NOT_VISITING = "not_visiting";

/** Members without a running plan, members who stopped coming, and members who left. */
export const INACTIVE_STATUSES: readonly StatusOption[] = [
  { value: "not_active", label: "All inactive members" },
  { value: "expired", label: "Plan expired" },
  { value: "frozen", label: "Frozen" },
  { value: "none", label: "No plan" },
  { value: NOT_VISITING, label: "Not visiting", deskOnly: true },
  { value: "inactive", label: "Left the gym" },
];

/** The choices for a saved default view (Customize). */
export const DEFAULT_STATUS_OPTIONS = [...CURRENT_STATUSES, ...INACTIVE_STATUSES].filter((option) => !option.deskOnly);

export function isInactiveStatus(status: string): boolean {
  return INACTIVE_STATUSES.some((option) => option.value === status);
}

/** The same rule as `status` on GET /members. */
export function matchesStatus(filter: string, accessStatus: string): boolean {
  if (filter === "all") return true;
  if (filter === "not_active") return ["expired", "frozen", "none", "inactive"].includes(accessStatus);
  return filter === accessStatus;
}

/** Where an old link to the Inactive view (`?tab=inactive&group=…`) leads now. */
export function inactiveHref(group: string | null): string {
  return `/members?status=${group && isInactiveStatus(group) ? group : "not_active"}`;
}
