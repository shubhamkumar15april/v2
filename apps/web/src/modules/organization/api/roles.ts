// Organization, roles and assignments, and invitations (Settings, Organization).
import type { components } from "@/generated/api-schema";
import type { Permission } from "@/generated/permissions";
import type { PageRead } from "@/shared/api/use-screen-read";
import { isWaiting, type Approval, type ApprovalRequested } from "@/shared/api/approvals";
import type { ApiFetch } from "@/shared/auth/session-context";
import { formatMoneyMinor, gymDayIn } from "@/shared/lib/format";
import type { OwnerStepUpInput } from "@/shared/ui/owner-step-up-fields";

type Schemas = components["schemas"];
export type Organization = Schemas["OrganizationDto"];
export type AssignableRole = Schemas["AssignableRoleDto"];
export type RoleAssignment = Schemas["RoleAssignmentDto"];
export type RoleAssignmentPage = Schemas["RoleAssignmentPageDto"];
export type Invitation = Schemas["InvitationDto"];
export type InvitationPage = Schemas["InvitationPageDto"];
export type GivenRole = AssignableRole["role"];
export type LimitKind = Schemas["ActionLimitDto"]["kind"];
export type RolesPage = PageRead<"organization", Organization>;

/** One request opens the page: the organization, the first roles and the open invitations. */
export const ROLES_PAGE_URL = "/api/v1/organization?include=assignments,invitations";

export interface AssignmentFilter {
  q: string;
  role: string;
  branchId: string;
  /** "due": only roles nobody has confirmed for 90 days. */
  review: "" | "due";
}

const get =
  <T>(path: string) =>
  async (apiFetch: ApiFetch): Promise<T> =>
    (await apiFetch<T>(path)).data;

export const getOrganization = get<Organization>("/api/v1/organization");

export function listAssignments(filter: AssignmentFilter) {
  return (apiFetch: ApiFetch, cursor: string | null): Promise<RoleAssignmentPage> => {
    const query = new URLSearchParams({ limit: "50" });
    for (const [key, value] of Object.entries({ ...filter, cursor })) if (value) query.set(key, value);
    return get<RoleAssignmentPage>(`/api/v1/role-assignments?${query}`)(apiFetch);
  };
}

export function listOpenInvitations(apiFetch: ApiFetch, cursor: string | null): Promise<InvitationPage> {
  const query = new URLSearchParams({ status: "open", limit: "50" });
  if (cursor) query.set("cursor", cursor);
  return get<InvitationPage>(`/api/v1/invitations?${query}`)(apiFetch);
}

export async function renameOrganization(apiFetch: ApiFetch, version: number, name: string): Promise<void> {
  await apiFetch("/api/v1/organization", { method: "PATCH", ifMatch: version, body: { name } });
}

/** A rule counts from the next request of everybody it concerns. */
export async function changeRules(
  apiFetch: ApiFetch,
  version: number,
  rules: Pick<Organization, "requireTwoStep" | "approveNewOwners" | "limits">,
  stepUp: OwnerStepUpInput,
): Promise<void> {
  await apiFetch("/api/v1/organization", { method: "PATCH", ifMatch: version, body: { ...rules, ...stepUp } });
}

export const LIMIT_KINDS: readonly { kind: LimitKind; title: string; hint: string }[] = [
  { kind: "refund", title: "Refunds", hint: "Money given back to a member." },
  { kind: "discount", title: "Discounts", hint: "On a new membership, a renewal or a plan change." },
  { kind: "void", title: "Voided invoices", hint: "The invoice's total." },
  { kind: "expense", title: "Expenses", hint: "Also what a delivery of stock cost." },
];

/** The currencies a limit needs an amount for: those of the branches, and any it was set in before. */
export const currenciesOf = ({ currencies, limits }: Organization): string[] => [
  ...new Set([...currencies, ...limits.map((limit) => limit.currency)]),
];

/** One line for each kind that has a limit. */
export const limitsOf = ({ limits }: Organization): string[] =>
  LIMIT_KINDS.flatMap(({ kind, title }) => {
    const amounts = limits
      .filter((limit) => limit.kind === kind)
      .map(({ aboveMinor, currency }) => formatMoneyMinor(aboveMinor, currency));
    return amounts.length ? [`${title} above ${amounts.join(" or ")}`] : [];
  });

export interface PlaceOfRole {
  role: GivenRole;
  /** Null for the whole organization. */
  branchId: string | null;
}

/** Null when it is done; otherwise what now waits for a second person. */
export async function giveRole(
  apiFetch: ApiFetch,
  given: PlaceOfRole & { userId: string; handOver?: boolean; lastDay?: string },
  stepUp: OwnerStepUpInput,
): Promise<Approval | null> {
  const { data } = await apiFetch<RoleAssignment | ApprovalRequested>("/api/v1/role-assignments", {
    method: "POST",
    body: { ...given, ...stepUp },
  });
  return isWaiting(data) ? data.approval : null;
}

/** `null` puts a permission back to what the role starts with. */
export async function changePermissions(
  apiFetch: ApiFetch,
  assignment: RoleAssignment,
  permissions: Partial<Record<Permission, boolean | null>>,
  stepUp: OwnerStepUpInput,
): Promise<void> {
  await changeAssignment(apiFetch, assignment, { permissions, ...stepUp });
}

const changeAssignment = (apiFetch: ApiFetch, assignment: RoleAssignment, body: Record<string, unknown>) =>
  apiFetch(`/api/v1/role-assignments/${encodeURIComponent(assignment.id)}`, {
    method: "PATCH",
    ifMatch: assignment.version,
    body,
  });

/** The last whole day of a role that ends by itself, or "". It ends at midnight, the moment before is still that day. */
export const lastDayOf = ({ expiresAt }: RoleAssignment, timeZone: string | undefined): string =>
  expiresAt ? gymDayIn(timeZone, new Date(Date.parse(expiresAt) - 1)) : "";

export async function changeLastDay(
  apiFetch: ApiFetch,
  assignment: RoleAssignment,
  lastDay: string | null,
  stepUp: OwnerStepUpInput,
): Promise<void> {
  await changeAssignment(apiFetch, assignment, { lastDay, ...stepUp });
}

/** Says that the person should keep the role; it is not due for a review again for 90 days. */
export async function confirmRole(apiFetch: ApiFetch, assignment: RoleAssignment): Promise<void> {
  await changeAssignment(apiFetch, assignment, { reviewed: true });
}

/** Whether nobody has looked at a role for the 90 days after which the server calls it due. */
export const reviewDue = ({ reviewedAt, createdAt }: RoleAssignment): boolean =>
  Date.now() - Date.parse(reviewedAt ?? createdAt) > 90 * 86_400_000;

export async function endRole(apiFetch: ApiFetch, assignment: RoleAssignment, stepUp: OwnerStepUpInput) {
  await apiFetch(`/api/v1/role-assignments/${encodeURIComponent(assignment.id)}/revoke`, {
    method: "POST",
    ifMatch: assignment.version,
    body: stepUp,
  });
}

/** The answer carries the invitation's secret once; only a hash of it is kept. */
export async function invitePerson(
  apiFetch: ApiFetch,
  person: PlaceOfRole & { email: string; displayName: string },
  stepUp: OwnerStepUpInput,
): Promise<Schemas["InvitationCreatedDto"] | ApprovalRequested> {
  const { data } = await apiFetch<Schemas["InvitationCreatedDto"] | ApprovalRequested>("/api/v1/invitations", {
    method: "POST",
    body: { ...person, ...stepUp },
  });
  return data;
}

export async function withdrawInvitation(apiFetch: ApiFetch, invitation: Invitation): Promise<void> {
  await apiFetch(`/api/v1/invitations/${encodeURIComponent(invitation.id)}/revoke`, { method: "POST" });
}

/** People with an account, for choosing who gets a role. */
export async function findPeople(apiFetch: ApiFetch, q: string): Promise<Schemas["UserListItemDto"][]> {
  const query = new URLSearchParams({ limit: "20", scope: "all" });
  if (q) query.set("q", q);
  return (await get<Schemas["UserPageDto"]>(`/api/v1/users?${query}`)(apiFetch)).items;
}
