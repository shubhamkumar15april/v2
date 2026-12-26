// Ledger reconciliation-incident API (served by the Billing module in .NET) for the privacy module's admin screen.
// Types come from the generated contract (packages/api-contract/openapi.json), never hand-written.
import type { components } from "@/generated/api-schema";
import { toQueryString } from "@/shared/api/query";
import type { ApiFetch } from "@/shared/auth/session-context";

type ReconciliationIncidentPage = components["schemas"]["ReconciliationIncidentPageDto"];
type ReconciliationRun = components["schemas"]["ReconciliationRunDto"];

/** One page of incidents, newest first. */
export async function listReconciliationIncidents(
  apiFetch: ApiFetch,
  cursor: string | null,
): Promise<ReconciliationIncidentPage> {
  const { data } = await apiFetch<ReconciliationIncidentPage>(
    `/api/v1/admin/reconciliation-incidents${toQueryString({ limit: 50, cursor })}`,
  );
  return data;
}

/** Reconciles the branch ledgers now; returns how many new incidents were opened. */
export async function runReconciliationCheck(apiFetch: ApiFetch): Promise<number> {
  const { data } = await apiFetch<ReconciliationRun>("/api/v1/admin/reconciliation-incidents/run", {
    method: "POST",
    body: {},
  });
  return data.detectedCount;
}

export async function resolveReconciliationIncident(
  apiFetch: ApiFetch,
  id: string,
  resolutionNote: string,
): Promise<void> {
  await apiFetch(`/api/v1/admin/reconciliation-incidents/${encodeURIComponent(id)}/resolve`, {
    method: "POST",
    body: { resolutionNote },
  });
}
