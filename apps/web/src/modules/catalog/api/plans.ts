// Plans API for the catalog module. Types come from the generated contract.
import type { components } from "@/generated/api-schema";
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
export async function listPlans(apiFetch: ApiFetch): Promise<Plan[]> {
  const { data } = await apiFetch<components["schemas"]["PlanPageDto"]>("/api/v1/plans");
  return data.items;
}

export async function createPlan(apiFetch: ApiFetch, input: NewPlan): Promise<void> {
  await apiFetch("/api/v1/plans", { method: "POST", body: input });
}

/** Appends an immutable price version; existing memberships keep theirs. */
export async function addPlanVersion(apiFetch: ApiFetch, planId: string, input: NewPlanVersion): Promise<void> {
  await apiFetch(`/api/v1/plans/${encodeURIComponent(planId)}/versions`, { method: "POST", body: input });
}

export async function archivePlan(apiFetch: ApiFetch, planId: string): Promise<void> {
  await apiFetch(`/api/v1/plans/${encodeURIComponent(planId)}/archive`, { method: "POST" });
}
