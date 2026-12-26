// Plans API for the catalog module. Types come from the generated contract.
import type { components } from "@/generated/api-schema";
import { toQueryString } from "@/shared/api/query";
import { readAllPages } from "@/shared/api/read-all-pages";
import type { ApiFetch } from "@/shared/auth/session-context";

export type Plan = components["schemas"]["PlanSummaryDto"];
export type PlanVersion = components["schemas"]["PlanVersionDto"];

export interface NewPlanVersion {
  durationDays: number;
  priceMinor: number;
  currency: string;
  freezeAllowed: boolean;
  maxFreezeDays: number;
  effectiveFrom: string;
}

export interface NewPlan extends NewPlanVersion {
  name: string;
  description: string;
}

/** Plans with every price version, by name. */
export async function listPlans(apiFetch: ApiFetch, readPage = listPlanPage): Promise<Plan[]> {
  return readAllPages((cursor) => readPage(apiFetch, cursor));
}

export type PlanPage = components["schemas"]["PlanPageDto"];

export async function listPlanPage(apiFetch: ApiFetch, cursor: string | null = null): Promise<PlanPage> {
  const { data } = await apiFetch<PlanPage>(`/api/v1/plans${toQueryString({ cursor })}`);
  return data;
}

export async function createPlan(apiFetch: ApiFetch, input: NewPlan): Promise<void> {
  await apiFetch("/api/v1/plans", { method: "POST", body: input });
}

/** Appends an immutable price version; existing memberships keep theirs. */
export async function addPlanVersion(apiFetch: ApiFetch, planId: string, input: NewPlanVersion): Promise<void> {
  await apiFetch(`/api/v1/plans/${encodeURIComponent(planId)}/versions`, { method: "POST", body: input });
}

/** Changes the plan's name and description. Prices change through a new version. */
export async function renamePlan(
  apiFetch: ApiFetch,
  plan: Pick<Plan, "id" | "version">,
  input: { name: string; description: string },
): Promise<void> {
  await apiFetch(`/api/v1/plans/${encodeURIComponent(plan.id)}`, {
    method: "PATCH",
    ifMatch: plan.version,
    body: input,
  });
}

/** Takes a plan off sale; existing memberships are unaffected. */
export async function archivePlan(apiFetch: ApiFetch, plan: Pick<Plan, "id" | "version">): Promise<void> {
  await apiFetch(`/api/v1/plans/${encodeURIComponent(plan.id)}`, {
    method: "PATCH",
    ifMatch: plan.version,
    body: { active: false },
  });
}
