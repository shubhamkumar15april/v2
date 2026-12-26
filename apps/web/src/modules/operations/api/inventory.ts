// Inventory API for the operations module. Types come from the generated contract.
import type { components } from "@/generated/api-schema";
import { toQueryString } from "@/shared/api/query";
import type { ApiFetch } from "@/shared/auth/session-context";
import { withWriteAttempt } from "@/shared/api/write-attempt";

export type InventoryItem = components["schemas"]["InventoryItemDto"];
export type InventoryPage = components["schemas"]["InventoryPageDto"];
export type InventoryMovement = components["schemas"]["InventoryMovementDto"];

export interface InventoryQuery {
  limit: number;
  q?: string;
  cursor?: string | null;
}

export interface NewInventoryItem {
  name: string;
  category?: string | null;
  unit?: string | null;
  reorderThreshold: number;
  supplier?: string | null;
  unitCostMinor: number;
}

export interface NewInventoryMovement {
  delta: number;
  reason?: string | null;
  note?: string | null;
  /** What a delivery cost: recorded as an expense with the movement (WF-51). */
  cost?: { amountMinor: number; reference?: string | null } | null;
}

export async function listInventory(apiFetch: ApiFetch, query: InventoryQuery): Promise<InventoryPage> {
  const { data } = await apiFetch<InventoryPage>(`/api/v1/inventory${toQueryString({ ...query })}`);
  return data;
}

export async function createInventoryItem(apiFetch: ApiFetch, input: NewInventoryItem): Promise<void> {
  await apiFetch("/api/v1/inventory", { method: "POST", body: input });
}

export async function recordInventoryMovement(
  apiFetch: ApiFetch,
  itemId: string,
  input: NewInventoryMovement,
): Promise<InventoryMovement> {
  // One key per submit, reused on retry, so a retried stock count is not recorded twice (F-07).
  const { data } = await withWriteAttempt(`POST /inventory/${itemId}/movements`, input, (idempotencyKey) =>
    apiFetch<InventoryMovement>(`/api/v1/inventory/${encodeURIComponent(itemId)}/movements`, {
      method: "POST",
      idempotencyKey,
      body: input,
    }),
  );
  return data;
}
