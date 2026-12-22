// Members API: directory, profile, workspace, history, edits, trainer, messaging consent and privacy actions.
import type { components } from "@/generated/api-schema";
import type { ApiFetch } from "@/shared/auth/session-context";
import { withWriteAttempt } from "@/shared/api/write-attempt";

type Schemas = components["schemas"];
export type MemberListItem = Schemas["MemberListItemDto"];
export type MemberList = Schemas["MemberListDto"];
export type MemberDetail = Schemas["MemberDetailDto"];
export type MemberWorkspace = Schemas["MemberWorkspaceDto"];
export type MemberHistory = Schemas["MemberHistoryDto"];
export type MemberDeleteCheck = Schemas["MemberDeleteCheckDto"];
export type DeletionRequest = Schemas["DeletionRequestDto"];
export type NewMember = Schemas["CreateMemberRequest"];
export type MemberPatch = Partial<Schemas["PatchMemberRequest"]>;

export interface MemberQuery {
  q?: string;
  status?: string;
  trainerId?: string;
  renewalDue?: boolean;
  limit: number;
  cursor?: string | null;
}

/** Owner step-up for destructive privacy actions: password plus TOTP when MFA is on. */
export interface OwnerStepUp {
  reason: string;
  currentPassword: string;
  totpCode?: string;
}

const memberPath = (id: string) => `/api/v1/members/${encodeURIComponent(id)}`;

export async function listMembers(apiFetch: ApiFetch, query: MemberQuery): Promise<MemberList> {
  const qs = new URLSearchParams();
  if (query.q) qs.set("q", query.q);
  if (query.status) qs.set("status", query.status);
  if (query.trainerId) qs.set("trainerId", query.trainerId);
  if (query.renewalDue) qs.set("renewalDue", "true");
  qs.set("limit", String(query.limit));
  if (query.cursor) qs.set("cursor", query.cursor);
  const { data } = await apiFetch<MemberList>(`/api/v1/members?${qs.toString()}`);
  return data;
}

export async function getMember(apiFetch: ApiFetch, id: string): Promise<MemberDetail> {
  const { data } = await apiFetch<MemberDetail>(memberPath(id));
  return data;
}

/** Profile plus everything the detail screen needs (trainers, plans, consent, biometrics) in one request. */
export async function getMemberWorkspace(apiFetch: ApiFetch, id: string): Promise<MemberWorkspace> {
  const { data } = await apiFetch<MemberWorkspace>(`${memberPath(id)}/workspace`);
  return data;
}

export async function getMemberHistory(apiFetch: ApiFetch, id: string): Promise<MemberHistory> {
  const { data } = await apiFetch<MemberHistory>(`${memberPath(id)}/history`);
  return data;
}

/** Download link for the member's CSV export (a plain browser download, not an apiFetch call). */
export function memberExportUrl(id: string): string {
  return `${memberPath(id)}/export?format=csv`;
}

export async function createMember(apiFetch: ApiFetch, input: NewMember): Promise<Schemas["CreatedMemberDto"]> {
  const { data } = await withWriteAttempt("POST /members", input, (idempotencyKey) =>
    apiFetch<Schemas["CreatedMemberDto"]>("/api/v1/members", { method: "POST", idempotencyKey, body: input }),
  );
  return data;
}

export async function updateMember(apiFetch: ApiFetch, id: string, version: number, patch: MemberPatch): Promise<void> {
  await apiFetch(memberPath(id), { method: "PATCH", ifMatch: version, body: patch });
}

export async function getMemberDeleteCheck(apiFetch: ApiFetch, id: string): Promise<MemberDeleteCheck> {
  const { data } = await apiFetch<MemberDeleteCheck>(`${memberPath(id)}/delete-check`);
  return data;
}

export async function deleteMember(
  apiFetch: ApiFetch,
  id: string,
  version: number,
  input: OwnerStepUp & { confirmationText: string },
): Promise<void> {
  await apiFetch(memberPath(id), { method: "DELETE", ifMatch: version, body: input });
}

export async function anonymizeMember(apiFetch: ApiFetch, id: string, input: OwnerStepUp): Promise<void> {
  await apiFetch(`${memberPath(id)}/anonymize`, { method: "POST", body: input });
}

export async function assignMemberTrainer(apiFetch: ApiFetch, id: string, trainerId: string): Promise<void> {
  await apiFetch(`${memberPath(id)}/trainer`, { method: "POST", body: { trainerId } });
}

export async function updateMessagingConsent(
  apiFetch: ApiFetch,
  id: string,
  consent: { smsOptIn: boolean; whatsappOptIn: boolean; emailOptIn: boolean; source: string },
): Promise<void> {
  await apiFetch(`${memberPath(id)}/messaging-consent`, { method: "PUT", body: consent });
}

export async function listDeletionRequests(apiFetch: ApiFetch, limit: number): Promise<DeletionRequest[]> {
  const { data } = await apiFetch<Schemas["DeletionRequestListDto"]>(
    `/api/v1/members/deletion-requests?limit=${limit}`,
  );
  return data.items;
}
