// Members API: directory, profile, workspace, history, edits, trainer, messaging consent and privacy actions.
import type { components } from "@/generated/api-schema";
import { toQueryString } from "@/shared/api/query";
import type { PageRead } from "@/shared/api/use-screen-read";
import type { ApiFetch } from "@/shared/auth/session-context";
import { withWriteAttempt } from "@/shared/api/write-attempt";

type Schemas = components["schemas"];
export type MemberListItem = Schemas["MemberListItemDto"];
export type MemberList = Schemas["MemberListDto"];
export type MemberDetail = Schemas["MemberDetailDto"];
export type MemberWorkspace = PageRead<"member", MemberDetail>;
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

function memberListQuery(query: MemberQuery): string {
  const qs = new URLSearchParams();
  if (query.q) qs.set("q", query.q);
  if (query.status) qs.set("status", query.status);
  if (query.trainerId) qs.set("trainerId", query.trainerId);
  if (query.renewalDue) qs.set("renewalDue", "true");
  qs.set("limit", String(query.limit));
  if (query.cursor) qs.set("cursor", query.cursor);
  return qs.toString();
}

export async function listMembers(apiFetch: ApiFetch, query: MemberQuery): Promise<MemberList> {
  const { data } = await apiFetch<MemberList>(`/api/v1/members?${memberListQuery(query)}`);
  return data;
}

/** What the Members page opens with: the list, the trainers for its filter and the branch overview. */
export type MembersWorkspace = PageRead<"members", MemberList>;
export const membersWorkspaceUrl = (query: MemberQuery) =>
  `/api/v1/members?${memberListQuery(query)}&include=trainers,overview`;

/** What Enroll and pay opens with: plans, trainers and, when the person was chosen before, the member or lead. */
export type EnrollWorkspace = Schemas["EnrollWorkspaceDto"];
export const enrollWorkspaceUrl = (person: { memberId?: string; leadId?: string }) =>
  `/api/v1/enroll/workspace${toQueryString(person)}`;

export async function getMember(apiFetch: ApiFetch, id: string): Promise<MemberDetail> {
  const { data } = await apiFetch<MemberDetail>(memberPath(id));
  return data;
}

/** Profile plus everything the detail screen needs (trainers, plans, consent, biometrics) in one request. */
export async function getMemberWorkspace(apiFetch: ApiFetch, id: string): Promise<MemberWorkspace> {
  const { data } = await apiFetch<MemberDetail>(
    `${memberPath(id)}?include=trainers,plans,biometrics,biometricMappings`,
  );
  const { included, ...member } = data;
  return { member, ...included };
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

/** Owner: moves the member and the rest of their plan to another branch; answers with their record there. */
export async function transferMember(
  apiFetch: ApiFetch,
  id: string,
  input: Schemas["TransferMemberRequest"],
): Promise<Schemas["MemberTransferredDto"]> {
  const path = `${memberPath(id)}/transfer`;
  const { data } = await withWriteAttempt(`POST ${path}`, input, (idempotencyKey) =>
    apiFetch<Schemas["MemberTransferredDto"]>(path, { method: "POST", idempotencyKey, body: input }),
  );
  return data;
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

/** Gives the member a trainer, against the version the screen loaded; the previous assignment ends today. */
export async function assignMemberTrainer(
  apiFetch: ApiFetch,
  id: string,
  version: number,
  trainerId: string,
): Promise<void> {
  await apiFetch(memberPath(id), { method: "PATCH", ifMatch: version, body: { trainerId } });
}

export async function updateMessagingConsent(
  apiFetch: ApiFetch,
  id: string,
  consent: { smsOptIn: boolean; whatsappOptIn: boolean; emailOptIn: boolean; source: string },
): Promise<void> {
  await apiFetch(`${memberPath(id)}/messaging-consent`, { method: "PUT", body: consent });
}

/** One page of deletion requests, newest first. */
export async function listDeletionRequests(
  apiFetch: ApiFetch,
  { cursor, limit }: { cursor?: string | null; limit: number },
): Promise<Schemas["DeletionRequestListDto"]> {
  const { data } = await apiFetch<Schemas["DeletionRequestListDto"]>(
    `/api/v1/members/deletion-requests${toQueryString({ limit, cursor })}`,
  );
  return data;
}
