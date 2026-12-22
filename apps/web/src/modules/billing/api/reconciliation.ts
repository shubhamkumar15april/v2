// Ledger reconciliation-incident API (served by the Billing module in .NET) for the privacy module's admin screen.
// Types come from the generated contract (packages/api-contract/openapi.json), never hand-written.
import type { components } from "@/generated/api-schema";
import type { ApiFetch } from "@/shared/auth/session-context";

export type ReconciliationIncident = components["schemas"]["ReconciliationIncidentDto"];
type ReconciliationIncidentPage = components["schemas"]["ReconciliationIncidentPageDto"];
type ReconciliationRun = components["schemas"]["ReconciliationRunDto"];

export async function listReconciliationIncidents(apiFetch: ApiFetch): Promise<ReconciliationIncident[]> {
  const { data } = await apiFetch<ReconciliationIncidentPage>("/api/v1/admin/reconciliation-incidents");
  return data.items;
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
