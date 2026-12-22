// Renewals API (renewal window and follow-ups). The backend serves these from the leads module; the screens live
// in memberships and members, which import this through @/modules/leads.
import type { components } from "@/generated/api-schema";
import type { ApiFetch } from "@/shared/auth/session-context";

export type Renewal = components["schemas"]["RenewalDto"];
export type RenewalPage = components["schemas"]["RenewalPageDto"];

export interface RenewalQuery {
  window: number;
  limit: number;
  q?: string;
  cursor?: string | null;
}

export interface NewFollowUp {
  outcome: string;
  note: string;
  followUpOn?: string | null;
  closePreviousOpen?: boolean;
}

/** Memberships ending within `window` days either side of today that have not been renewed. */
export async function listRenewals(apiFetch: ApiFetch, query: RenewalQuery): Promise<RenewalPage> {
  const qs = new URLSearchParams({ window: String(query.window), limit: String(query.limit) });
  if (query.q) qs.set("q", query.q);
  if (query.cursor) qs.set("cursor", query.cursor);
  const { data } = await apiFetch<RenewalPage>(`/api/v1/renewals?${qs.toString()}`);
  return data;
}

export async function createFollowUp(apiFetch: ApiFetch, membershipId: string, input: NewFollowUp): Promise<void> {
  await apiFetch(`/api/v1/memberships/${encodeURIComponent(membershipId)}/follow-ups`, { method: "POST", body: input });
}

export async function closeFollowUp(apiFetch: ApiFetch, membershipId: string, followUpId: string): Promise<void> {
  await apiFetch(
    `/api/v1/memberships/${encodeURIComponent(membershipId)}/follow-ups/${encodeURIComponent(followUpId)}/close`,
    { method: "POST" },
  );
}
