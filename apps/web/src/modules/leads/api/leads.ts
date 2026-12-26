// Leads API for the leads module. Types come from the generated contract.
import type { components } from "@/generated/api-schema";
import type { PersonDetails } from "@/shared/lib/person-details";
import type { ApiFetch } from "@/shared/auth/session-context";

export type Lead = components["schemas"]["LeadSummaryDto"];
export type LeadPage = components["schemas"]["LeadPageDto"];
export type LeadDetail = components["schemas"]["LeadDetailDto"];

export interface LeadQuery {
  limit: number;
  stage?: string;
  followUpDue?: boolean;
  q?: string;
  cursor?: string | null;
}

export interface NewLead {
  firstName: string;
  lastName: string;
  phone: string;
  email: string | null;
  source: string;
  followUpOn: string | null;
  /** Left out when nothing was typed. */
  details?: PersonDetails;
}

/** What Edit mode saves. An empty email or follow-up date clears it. */
export interface LeadEdit {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  source: string;
  followUpOn: string;
  details?: PersonDetails;
}

export interface LeadStageMove {
  stage: string;
  lostReason: string | null;
  trialAt: string | null;
}

export interface LeadConversion {
  memberId: string;
  linkedExisting: boolean;
}

/** One keyset page of leads with the branch-wide stage funnel. */
export async function listLeads(apiFetch: ApiFetch, query: LeadQuery): Promise<LeadPage> {
  const qs = new URLSearchParams({ limit: String(query.limit) });
  if (query.cursor) qs.set("cursor", query.cursor);
  if (query.stage) qs.set("stage", query.stage);
  if (query.followUpDue) qs.set("followUpDue", "true");
  if (query.q) qs.set("q", query.q);
  const { data } = await apiFetch<LeadPage>(`/api/v1/leads?${qs.toString()}`);
  return data;
}

export async function getLead(apiFetch: ApiFetch, id: string): Promise<LeadDetail> {
  const { data } = await apiFetch<LeadDetail>(`/api/v1/leads/${encodeURIComponent(id)}`);
  return data;
}

/** POST /leads; answers the new lead (only its id is used). */
export async function createLead(apiFetch: ApiFetch, input: NewLead): Promise<{ id: string }> {
  const { data } = await apiFetch<{ id: string }>("/api/v1/leads", { method: "POST", body: input });
  return { id: data.id };
}

/** PATCH /leads/{id} with only the email (other fields keep their values); needs the lead's version. */
export async function setLeadEmail(apiFetch: ApiFetch, id: string, version: number, email: string): Promise<void> {
  await apiFetch(`/api/v1/leads/${encodeURIComponent(id)}`, { method: "PATCH", ifMatch: version, body: { email } });
}

/** PATCH /leads/{id} with who is asking and how to reach them; needs the lead's version. */
export async function updateLead(apiFetch: ApiFetch, id: string, version: number, edit: LeadEdit): Promise<void> {
  await apiFetch(`/api/v1/leads/${encodeURIComponent(id)}`, { method: "PATCH", ifMatch: version, body: edit });
}

export async function moveLeadStage(
  apiFetch: ApiFetch,
  id: string,
  version: number,
  move: LeadStageMove,
): Promise<void> {
  await apiFetch(`/api/v1/leads/${encodeURIComponent(id)}`, { method: "PATCH", ifMatch: version, body: move });
}

export async function addLeadActivity(apiFetch: ApiFetch, id: string, type: string, note: string): Promise<void> {
  await apiFetch(`/api/v1/leads/${encodeURIComponent(id)}/activities`, { method: "POST", body: { type, note } });
}

/** Converts the lead into a member, or links it to the confirmed existing member with the same phone. */
export async function convertLead(
  apiFetch: ApiFetch,
  id: string,
  confirmExistingMemberId: string | null,
): Promise<LeadConversion> {
  const { data } = await apiFetch<LeadConversion>(`/api/v1/leads/${encodeURIComponent(id)}/convert`, {
    method: "POST",
    idempotencyKey: `conv-${id}-${confirmExistingMemberId ?? "new"}`,
    body: { confirmExistingMemberId, planVersionId: null, startDate: null },
  });
  return data;
}

/**
 * Makes the lead a member (or links the confirmed one) and returns the member's id. A member needs an email, so a lead
 * without one gets it first. Reads the lead again, so calling it once more after a failure never sends an old version,
 * and a lead that was already converted just answers with its member.
 */
export async function convertLeadToMember(
  apiFetch: ApiFetch,
  id: string,
  { email, confirmExistingMemberId }: { email: string; confirmExistingMemberId: string | null },
): Promise<string> {
  const lead = await getLead(apiFetch, id);
  if (lead.convertedMemberId) return lead.convertedMemberId;
  if (!lead.email && email && !confirmExistingMemberId) await setLeadEmail(apiFetch, id, lead.version, email);
  return (await convertLead(apiFetch, id, confirmExistingMemberId)).memberId;
}
