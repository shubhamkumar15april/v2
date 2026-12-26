// Pay now: one operation starts, checks and stops an invoice's online payment. Razorpay's own page takes the money;
// the server records it in the ledger once Razorpay confirms it.
import type { components } from "@/generated/api-schema";
import type { ApiFetch } from "@/shared/auth/session-context";

type OnlinePaymentBody = components["schemas"]["OnlinePaymentRequest"];
export type OnlinePayment = components["schemas"]["OnlinePaymentDto"];
export type WaitingOnlinePayment = components["schemas"]["WaitingOnlinePaymentDto"];

async function send(apiFetch: ApiFetch, invoiceId: string, body: OnlinePaymentBody): Promise<OnlinePayment> {
  const { data } = await apiFetch<OnlinePayment>(`/api/v1/invoices/${encodeURIComponent(invoiceId)}/online-payment`, {
    method: "POST",
    body,
  });
  return data;
}

/** Makes the payment link, or returns the invoice's waiting one. Safe to repeat. A member sends no amount: all that is due. */
export function startOnlinePayment(apiFetch: ApiFetch, invoiceId: string, amountMinor: number | null) {
  return send(apiFetch, invoiceId, amountMinor === null ? {} : { amountMinor });
}

/** The request's state now; records the payment when Razorpay has it. */
export function checkOnlinePayment(apiFetch: ApiFetch, invoiceId: string, requestId: string) {
  return send(apiFetch, invoiceId, { requestId });
}

/** Stops the link. A payment made a moment earlier is recorded instead, so read the status that comes back. */
export function stopOnlinePayment(apiFetch: ApiFetch, invoiceId: string, requestId: string) {
  return send(apiFetch, invoiceId, { requestId, cancel: true });
}
