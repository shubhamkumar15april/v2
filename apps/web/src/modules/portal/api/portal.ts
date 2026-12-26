// Portal API: the member and trainer portals, member self-service (export, deletion request), health-data consents,
// fitness assessments and versioned workout plans.
import type { components } from "@/generated/api-schema";
import { toQueryString } from "@/shared/api/query";
import type { PageRead } from "@/shared/api/use-screen-read";
import type { ApiFetch } from "@/shared/auth/session-context";

type Schemas = components["schemas"];
export type Portal = Schemas["PortalDto"];
export type AssessmentList = Schemas["AssessmentListDto"];
export type Consent = Schemas["ConsentDto"];
export type WorkoutPlanList = Schemas["WorkoutPlanListDto"];

const memberPath = (id: string) => `/api/v1/members/${encodeURIComponent(id)}`;
const planPath = (id: string) => `/api/v1/workout-plans/${encodeURIComponent(id)}`;

/** Download link for the signed-in member's own CSV export (a plain browser download). */
export const PORTAL_EXPORT_URL = "/api/v1/portal/member/export";

/** The signed-in person's portal: `member` is filled for a member, `trainer` for a trainer. */
export async function getPortal(apiFetch: ApiFetch): Promise<Portal> {
  const { data } = await apiFetch<Portal>("/api/v1/portal");
  return data;
}

/** What Workouts and Assessments open with: whose records these are, and the first member's. */
export type PortalWorkspace = PageRead<"portal", Portal>;
export const portalWorkspaceUrl = (include: "workouts" | "assessments", memberId: string | null) =>
  `/api/v1/portal${toQueryString({ include, memberId })}`;

export async function requestMyDeletion(apiFetch: ApiFetch, reason: string): Promise<void> {
  await apiFetch("/api/v1/portal/member/deletion-request", { method: "POST", body: { reason } });
}

export async function listAssessments(apiFetch: ApiFetch, memberId: string): Promise<AssessmentList> {
  const { data } = await apiFetch<AssessmentList>(`${memberPath(memberId)}/assessments`);
  return data;
}

export async function createAssessment(
  apiFetch: ApiFetch,
  memberId: string,
  input: { measuresJson: string; notes: string | null; assessedOn: string | null },
): Promise<void> {
  await apiFetch(`${memberPath(memberId)}/assessments`, { method: "POST", body: input });
}

export async function grantConsent(
  apiFetch: ApiFetch,
  memberId: string,
  purpose: string,
  evidenceNote: string,
): Promise<void> {
  await apiFetch(`${memberPath(memberId)}/consents`, { method: "POST", body: { purpose, evidenceNote } });
}

export async function withdrawConsent(apiFetch: ApiFetch, consentId: string): Promise<void> {
  await apiFetch(`/api/v1/consents/${encodeURIComponent(consentId)}/withdraw`, { method: "POST", body: {} });
}

export async function listWorkoutPlans(apiFetch: ApiFetch, memberId: string): Promise<WorkoutPlanList> {
  const { data } = await apiFetch<WorkoutPlanList>(`${memberPath(memberId)}/workout-plans`);
  return data;
}

export async function createWorkoutPlan(
  apiFetch: ApiFetch,
  memberId: string,
  input: { title: string; contentJson: string },
): Promise<void> {
  await apiFetch(`${memberPath(memberId)}/workout-plans`, { method: "POST", body: input });
}

/** Adds a draft version; published versions are immutable. */
export async function createWorkoutPlanVersion(apiFetch: ApiFetch, planId: string, contentJson: string): Promise<void> {
  await apiFetch(`${planPath(planId)}/versions`, { method: "POST", body: { contentJson } });
}

export async function publishWorkoutPlanVersion(apiFetch: ApiFetch, planId: string, versionId: string): Promise<void> {
  await apiFetch(`${planPath(planId)}/versions/${encodeURIComponent(versionId)}/publish`, { method: "POST", body: {} });
}
