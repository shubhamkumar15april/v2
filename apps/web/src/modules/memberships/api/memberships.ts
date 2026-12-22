// Memberships API: enrollment, renewal, freeze/resume and cancellation. Enrollment and renewal create invoices, so
// they carry an Idempotency-Key kept across retries of the same action (shared/api/write-attempt.ts).
import type { components } from "@/generated/api-schema";
import type { ApiFetch } from "@/shared/auth/session-context";
import { withWriteAttempt } from "@/shared/api/write-attempt";

type Schemas = components["schemas"];
export type Enrollment = Schemas["EnrollmentDto"];
export type EnrollmentInput = Schemas["EnrollmentRequest"];
export type MembershipRenewed = Schemas["MembershipRenewedDto"];

const membershipPath = (id: string) => `/api/v1/memberships/${encodeURIComponent(id)}`;

export async function enrollMember(apiFetch: ApiFetch, input: EnrollmentInput): Promise<Enrollment> {
  const { data } = await withWriteAttempt("POST /enrollments", input, (idempotencyKey) =>
    apiFetch<Enrollment>("/api/v1/enrollments", { method: "POST", idempotencyKey, body: input }),
  );
  return data;
}

/** An optional management discount (WF-22) on enrollment, renewal or a plan change. */
export interface DiscountInput {
  discountMinor: number;
  discountReason: string;
}

export async function renewMembership(
  apiFetch: ApiFetch,
  membershipId: string,
  planVersionId: string,
  startDate: string | null = null,
  discount: DiscountInput | null = null,
): Promise<MembershipRenewed> {
  const path = `${membershipPath(membershipId)}/renew`;
  const body = { planVersionId, startDate, ...discount };
  const { data } = await withWriteAttempt(`POST ${path}`, body, (idempotencyKey) =>
    apiFetch<MembershipRenewed>(path, { method: "POST", idempotencyKey, body }),
  );
  return data;
}

export async function changeMembershipPlan(
  apiFetch: ApiFetch,
  membershipId: string,
  planVersionId: string,
  discount: DiscountInput | null = null,
): Promise<Schemas["PlanChangedDto"]> {
  const path = `${membershipPath(membershipId)}/change-plan`;
  const body = { planVersionId, ...discount };
  const { data } = await withWriteAttempt(`POST ${path}`, body, (idempotencyKey) =>
    apiFetch<Schemas["PlanChangedDto"]>(path, { method: "POST", idempotencyKey, body }),
  );
  return data;
}

export async function setAutoRenew(apiFetch: ApiFetch, membershipId: string, autoRenew: boolean): Promise<void> {
  await apiFetch(`${membershipPath(membershipId)}/auto-renew`, { method: "PUT", body: { autoRenew } });
}

export async function runAutoRenewals(apiFetch: ApiFetch): Promise<Schemas["AutoRenewRunDto"]> {
  const { data } = await apiFetch<Schemas["AutoRenewRunDto"]>("/api/v1/renewals/auto-run", {
    method: "POST",
    body: {},
  });
  return data;
}

export async function freezeMembership(
  apiFetch: ApiFetch,
  membershipId: string,
  input: Schemas["FreezeMembershipRequest"],
): Promise<void> {
  await apiFetch(`${membershipPath(membershipId)}/freeze`, { method: "POST", body: input });
}

export async function resumeMembership(apiFetch: ApiFetch, membershipId: string, reason: string | null): Promise<void> {
  await apiFetch(`${membershipPath(membershipId)}/resume`, { method: "POST", body: { reason } });
}

export async function cancelMembership(
  apiFetch: ApiFetch,
  membershipId: string,
  input: Schemas["CancelMembershipRequest"],
): Promise<void> {
  await apiFetch(`${membershipPath(membershipId)}/cancel`, { method: "POST", body: input });
}
