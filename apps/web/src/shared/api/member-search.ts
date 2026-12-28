// The members that match a few typed letters, for the app-wide search. Type from the generated contract.
import type { components } from "@/generated/api-schema";
import type { ApiFetch } from "@/shared/auth/session-context";

/** GET /members?q=: the member list's own search. */
export async function searchMembers(apiFetch: ApiFetch, q: string, limit: number) {
  const query = new URLSearchParams({ q, limit: String(limit) });
  const { data } = await apiFetch<components["schemas"]["MemberListDto"]>(`/api/v1/members?${query}`);
  return data;
}
