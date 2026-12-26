// Today's branch overview (gym day, currency and counters), read by many screens. Type from the generated contract.
import type { components } from "@/generated/api-schema";
import type { ApiFetch } from "@/shared/auth/session-context";

export type BranchOverview = components["schemas"]["OverviewDto"];

/** What the gym desk shows beside its counters. */
export const HOME_PARTS = ["insights", "renewals", "classes", "audit"] as const;
/** The gym desk's one read. The app start brings its answer when the app opens there. */
export const HOME_READ = `/api/v1/overview?include=${HOME_PARTS.join(",")}`;

/** GET /overview: the branch's gym day, currency and today's counters. */
export async function getBranchOverview(apiFetch: ApiFetch): Promise<BranchOverview> {
  const { data } = await apiFetch<BranchOverview>("/api/v1/overview");
  return data;
}
