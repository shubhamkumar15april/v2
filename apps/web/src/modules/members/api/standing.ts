// Member standing API (round 8 workflows): suspension and reactivation, inactive members.
import type { components } from "@/generated/api-schema";
import { toQueryString } from "@/shared/api/query";
import type { ApiFetch } from "@/shared/auth/session-context";

type Schemas = components["schemas"];
export type MemberSuspension = Schemas["MemberSuspensionDto"];
export type InactiveMembers = Schemas["InactiveMembersDto"];

const memberPath = (id: string) => `/api/v1/members/${encodeURIComponent(id)}`;

export async function suspendMember(apiFetch: ApiFetch, memberId: string, reason: string): Promise<void> {
  await apiFetch(`${memberPath(memberId)}/suspension`, { method: "PUT", body: { suspended: true, reason } });
}

export async function reactivateMember(apiFetch: ApiFetch, memberId: string, note: string | null): Promise<void> {
  await apiFetch(`${memberPath(memberId)}/suspension`, { method: "PUT", body: { suspended: false, note } });
}

/** One page of members with a plan and no check-in for `days` days: never seen first, then the longest away. */
export async function listInactiveMembers(
  apiFetch: ApiFetch,
  { days, limit, cursor }: { days: number; limit: number; cursor?: string | null },
): Promise<InactiveMembers> {
  const { data } = await apiFetch<InactiveMembers>(`/api/v1/members/inactive${toQueryString({ days, limit, cursor })}`);
  return data;
}
