// Billing ledger API: invoices and payments (list, detail, record, allocate on record, refund, void).
// Money writes carry a fresh Idempotency-Key per user action.
import type { components } from "@/generated/api-schema";
import { isWaiting, type Approval, type ApprovalRequested } from "@/shared/api/approvals";
import type { ApiFetch } from "@/shared/auth/session-context";
import type { OwnerStepUpInput } from "@/shared/ui/owner-step-up-fields";
import { withWriteAttempt } from "@/shared/api/write-attempt";

export type InvoiceRow = components["schemas"]["InvoiceListItemDto"];
export type InvoicePage = components["schemas"]["InvoicePageDto"];
export type InvoiceDetail = components["schemas"]["InvoiceDetailDto"];
export type PaymentRow = components["schemas"]["PaymentListItemDto"];
export type PaymentPage = components["schemas"]["PaymentPageDto"];
export type PaymentDetail = components["schemas"]["PaymentDetailDto"];
export type PaymentRecorded = components["schemas"]["PaymentRecordedDto"];
export type ProviderRefundRequest = components["schemas"]["PaymentRefundRequestDto"];

export interface InvoiceQuery {
  limit: number;
  status?: string;
  memberId?: string;
  q?: string;
  cursor?: string | null;
}

export interface PaymentQuery {
  limit: number;
  memberId?: string;
  cursor?: string | null;
}

export interface NewPayment {
  memberId: string;
  amountMinor: number;
  currency: string;
  method: string;
  receivedAt?: string | null;
  externalReference?: string | null;
  allocations?: { invoiceId: string; amountMinor: number }[] | null;
}

/** Refunds need Owner step-up: the current password, plus the authenticator code when MFA is on. */
export interface NewRefund extends OwnerStepUpInput {
  amountMinor: number;
  reason: string;
  deallocations: { invoiceId: string; amountMinor: number }[];
}

export async function listInvoices(apiFetch: ApiFetch, query: InvoiceQuery): Promise<InvoicePage> {
  const qs = new URLSearchParams({ limit: String(query.limit) });
  if (query.memberId) qs.set("memberId", query.memberId);
  if (query.status) qs.set("status", query.status);
  if (query.cursor) qs.set("cursor", query.cursor);
  if (query.q) qs.set("q", query.q);
  const { data } = await apiFetch<InvoicePage>(`/api/v1/invoices?${qs.toString()}`);
  return data;
}

export async function getInvoice(apiFetch: ApiFetch, id: string): Promise<InvoiceDetail> {
  const { data } = await apiFetch<InvoiceDetail>(`/api/v1/invoices/${encodeURIComponent(id)}`);
  return data;
}

/** Null when the invoice is void; otherwise what now waits for a second person. */
export async function voidInvoice(
  apiFetch: ApiFetch,
  id: string,
  version: number,
  reason: string,
): Promise<Approval | null> {
  const { data } = await apiFetch<object | ApprovalRequested>(`/api/v1/invoices/${encodeURIComponent(id)}/void`, {
    method: "POST",
    ifMatch: version,
    body: { reason },
  });
  return isWaiting(data) ? data.approval : null;
}

export async function listPayments(apiFetch: ApiFetch, query: PaymentQuery): Promise<PaymentPage> {
  const qs = new URLSearchParams({ limit: String(query.limit) });
  if (query.memberId) qs.set("memberId", query.memberId);
  if (query.cursor) qs.set("cursor", query.cursor);
  const { data } = await apiFetch<PaymentPage>(`/api/v1/payments?${qs.toString()}`);
  return data;
}

export async function getPayment(
  apiFetch: ApiFetch,
  id: string,
  options: { fresh?: boolean } = {},
): Promise<PaymentDetail> {
  const { data } = await apiFetch<PaymentDetail>(`/api/v1/payments/${encodeURIComponent(id)}`, options);
  return data;
}

export async function recordPayment(apiFetch: ApiFetch, input: NewPayment): Promise<PaymentRecorded> {
  const { data } = await withWriteAttempt("POST /payments", input, (idempotencyKey) =>
    apiFetch<PaymentRecorded>("/api/v1/payments", { method: "POST", idempotencyKey, body: input }),
  );
  return data;
}

/** Records a refund that was already given back by hand. True when it waits for a second person first. */
export async function refundPayment(apiFetch: ApiFetch, id: string, input: NewRefund): Promise<boolean> {
  const { data } = await sendRefund(apiFetch, id, input);
  return (data as Partial<ProviderRefundRequest>).status === "awaiting_approval";
}

/** Asks Razorpay to send the money back. The answer says how far it is; Forge records it once it has gone back. */
export async function refundThroughRazorpay(apiFetch: ApiFetch, id: string, input: NewRefund) {
  const { data } = await sendRefund(apiFetch, id, { ...input, throughProvider: true });
  return data as ProviderRefundRequest;
}

function sendRefund(apiFetch: ApiFetch, id: string, input: NewRefund & { throughProvider?: boolean }) {
  const path = `/api/v1/payments/${encodeURIComponent(id)}/refunds`;
  return withWriteAttempt(`POST ${path}`, input, (idempotencyKey) =>
    apiFetch(path, { method: "POST", idempotencyKey, body: input }),
  );
}
