// Counter API (round 8 workflows): cash desk opening and closing, product sales and overdue reminders.
import type { components } from "@/generated/api-schema";
import type { ApiFetch } from "@/shared/auth/session-context";
import { withWriteAttempt } from "@/shared/api/write-attempt";

type Schemas = components["schemas"];
export type CashDesk = Schemas["CashDeskDto"];
export type CashSession = Schemas["CashSessionDto"];
export type SaleCatalogItem = Schemas["SaleCatalogItemDto"];
export type SaleCreated = Schemas["SaleCreatedDto"];
export type SaleLine = Schemas["SaleLineRequest"];

export async function getCashDesk(apiFetch: ApiFetch): Promise<CashDesk> {
  const { data } = await apiFetch<CashDesk>("/api/v1/cash-desk", { fresh: true });
  return data;
}

export async function openCashDesk(apiFetch: ApiFetch, openingFloatMinor: number): Promise<CashSession> {
  const { data } = await apiFetch<CashSession>("/api/v1/cash-desk/open", {
    method: "POST",
    body: { openingFloatMinor },
  });
  return data;
}

export async function closeCashDesk(
  apiFetch: ApiFetch,
  countedMinor: number,
  note: string | null,
): Promise<CashSession> {
  const { data } = await apiFetch<CashSession>("/api/v1/cash-desk/close", {
    method: "POST",
    body: { countedMinor, note },
  });
  return data;
}

export async function getSaleCatalog(apiFetch: ApiFetch): Promise<SaleCatalogItem[]> {
  const { data } = await apiFetch<Schemas["SaleCatalogDto"]>("/api/v1/sales/catalog", { fresh: true });
  return data.items;
}

export async function setSalePrice(apiFetch: ApiFetch, itemId: string, salePriceMinor: number | null): Promise<void> {
  await apiFetch(`/api/v1/inventory/${encodeURIComponent(itemId)}/sale-price`, {
    method: "PUT",
    body: { salePriceMinor },
  });
}

/** A sale creates an invoice, so it carries an Idempotency-Key kept across retries of the same sale. */
export async function createSale(apiFetch: ApiFetch, memberId: string, lines: SaleLine[]): Promise<SaleCreated> {
  const body = { memberId, lines };
  const { data } = await withWriteAttempt("POST /sales", body, (idempotencyKey) =>
    apiFetch<SaleCreated>("/api/v1/sales", { method: "POST", idempotencyKey, body }),
  );
  return data;
}

export async function queueOverdueReminders(
  apiFetch: ApiFetch,
  channel: "sms" | "whatsapp" | "email",
): Promise<Schemas["OverdueRemindersDto"]> {
  const { data } = await apiFetch<Schemas["OverdueRemindersDto"]>("/api/v1/billing/overdue-reminders", {
    method: "POST",
    body: { channel },
  });
  return data;
}
