// Counter API (round 8 workflows): cash desk opening and closing, product sales and overdue reminders.
import type { components } from "@/generated/api-schema";
import { toQueryString } from "@/shared/api/query";
import { readAllPages } from "@/shared/api/read-all-pages";
import type { ApiFetch } from "@/shared/auth/session-context";
import { withWriteAttempt } from "@/shared/api/write-attempt";

type Schemas = components["schemas"];
export type CashDesk = Schemas["CashDeskDto"];
export type CashSession = Schemas["CashSessionDto"];
export type SaleItem = Schemas["InventoryItemDto"];
export type SaleCreated = Schemas["SaleCreatedDto"];
export type SaleLine = Schemas["SaleLineRequest"];

export async function getCashDesk(apiFetch: ApiFetch): Promise<CashDesk> {
  const { data } = await apiFetch<CashDesk>("/api/v1/cash-desk", { fresh: true });
  return data;
}

export async function openCashDesk(apiFetch: ApiFetch, openingFloatMinor: number): Promise<CashSession> {
  const { data } = await apiFetch<CashSession>("/api/v1/cash-desk", {
    method: "PUT",
    body: { status: "open", openingFloatMinor },
  });
  return data;
}

export async function closeCashDesk(
  apiFetch: ApiFetch,
  countedMinor: number,
  note: string | null,
): Promise<CashSession> {
  const { data } = await apiFetch<CashSession>("/api/v1/cash-desk", {
    method: "PUT",
    body: { status: "closed", countedMinor, note },
  });
  return data;
}

/** Every stock item with its price and quantity: the inventory list, read page by page. */
export async function listSaleItems(apiFetch: ApiFetch): Promise<SaleItem[]> {
  return readAllPages(async (cursor) => {
    const query = toQueryString({ limit: "100", cursor });
    const { data } = await apiFetch<Schemas["InventoryPageDto"]>(`/api/v1/inventory${query}`, { fresh: true });
    return data;
  });
}

export async function setSalePrice(
  apiFetch: ApiFetch,
  item: Pick<SaleItem, "id" | "version">,
  salePriceMinor: number | null,
): Promise<void> {
  await apiFetch(`/api/v1/inventory/${encodeURIComponent(item.id)}/sale-price`, {
    method: "PUT",
    ifMatch: item.version,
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
