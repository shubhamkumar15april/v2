// Renewals API (renewal window and follow-ups). The backend serves these from the leads module; the screens live
// in memberships and members, which import this through @/modules/leads.
import type { components } from "@/generated/api-schema";
import type { PageRead } from "@/shared/api/use-screen-read";
import type { ApiFetch } from "@/shared/auth/session-context";

export type Renewal = components["schemas"]["RenewalDto"];
export type RenewalPage = components["schemas"]["RenewalPageDto"];

export interface RenewalQuery {
  /** Days either side of today; without it, the branch's renewal window. */
  window?: number;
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

/** Memberships ending within the window that have not been renewed. */
function renewalQuery(query: RenewalQuery): string {
  const qs = new URLSearchParams({ limit: String(query.limit) });
  if (query.window) qs.set("window", String(query.window));
  if (query.q) qs.set("q", query.q);
  if (query.cursor) qs.set("cursor", query.cursor);
  return qs.toString();
}

export async function listRenewals(apiFetch: ApiFetch, query: RenewalQuery): Promise<RenewalPage> {
  const { data } = await apiFetch<RenewalPage>(`/api/v1/renewals?${renewalQuery(query)}`);
  return data;
}

/** What the Renewals page opens with: the list and the members who have not visited for 14 days. */
export type RenewalsWorkspace = PageRead<"renewals", components["schemas"]["RenewalPageDto"]>;
export const renewalsWorkspaceUrl = (query: RenewalQuery) => `/api/v1/renewals?${renewalQuery(query)}&include=inactive`;

export async function createFollowUp(apiFetch: ApiFetch, membershipId: string, input: NewFollowUp): Promise<void> {
  await apiFetch(`/api/v1/memberships/${encodeURIComponent(membershipId)}/follow-ups`, { method: "POST", body: input });
}

export async function closeFollowUp(apiFetch: ApiFetch, membershipId: string, followUpId: string): Promise<void> {
  await apiFetch(
    `/api/v1/memberships/${encodeURIComponent(membershipId)}/follow-ups/${encodeURIComponent(followUpId)}/close`,
    { method: "POST" },
  );
}
