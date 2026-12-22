// Member standing API (round 8 workflows): suspension and reactivation, inactive members.
import type { components } from "@/generated/api-schema";
import { toQueryString } from "@/shared/api/query";
import type { ApiFetch } from "@/shared/auth/session-context";

type Schemas = components["schemas"];
export type MemberSuspensions = Schemas["MemberSuspensionsDto"];
export type InactiveMembers = Schemas["InactiveMembersDto"];

const memberPath = (id: string) => `/api/v1/members/${encodeURIComponent(id)}`;

export async function getSuspensions(apiFetch: ApiFetch, memberId: string): Promise<MemberSuspensions> {
  const { data } = await apiFetch<MemberSuspensions>(`${memberPath(memberId)}/suspensions`, { fresh: true });
  return data;
}

export async function suspendMember(apiFetch: ApiFetch, memberId: string, reason: string): Promise<void> {
  await apiFetch(`${memberPath(memberId)}/suspend`, { method: "POST", body: { reason } });
}

export async function reactivateMember(apiFetch: ApiFetch, memberId: string, note: string | null): Promise<void> {
  await apiFetch(`${memberPath(memberId)}/reactivate`, { method: "POST", body: { note } });
}

export async function listInactiveMembers(apiFetch: ApiFetch, days: number): Promise<InactiveMembers> {
  const { data } = await apiFetch<InactiveMembers>(`/api/v1/members/inactive${toQueryString({ days: String(days) })}`);
  return data;
}
