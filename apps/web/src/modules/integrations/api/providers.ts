// Integrations API: payment, messaging and accounting connectors, the reminder queue and payment webhook events.
import type { components } from "@/generated/api-schema";
import type { ApiFetch } from "@/shared/auth/session-context";

type Schemas = components["schemas"];
export type ProviderCategory = "payment" | "messaging" | "accounting";
export type ProviderConnector = Schemas["ProviderConnectorDto"];
export type ReminderJob = Schemas["ReminderJobDto"];
export type PaymentWebhookEvent = Schemas["PaymentWebhookEventDto"];

export interface ProviderInput {
  provider: string;
  endpointUrl?: string;
  secret?: string;
  enabled: boolean;
  /** Payment connector changes need Owner step-up. */
  currentPassword?: string;
  totpCode?: string;
}

export async function listProviders(apiFetch: ApiFetch): Promise<ProviderConnector[]> {
  const { data } = await apiFetch<Schemas["ProviderConnectorListDto"]>("/api/v1/integrations/providers");
  return data.items;
}

/** Saves one connector; a secret, when given, is encrypted at rest and only its mask comes back. */
export async function saveProvider(
  apiFetch: ApiFetch,
  category: ProviderCategory,
  input: ProviderInput,
): Promise<ProviderConnector> {
  const { data } = await apiFetch<Schemas["ProviderConnectorSavedDto"]>(`/api/v1/integrations/providers/${category}`, {
    method: "PUT",
    body: input,
  });
  return data.item;
}

export async function listReminderJobs(apiFetch: ApiFetch, limit: number): Promise<ReminderJob[]> {
  const { data } = await apiFetch<Schemas["ReminderJobListDto"]>(`/api/v1/integrations/reminders?limit=${limit}`);
  return data.items;
}

export async function dispatchReminders(apiFetch: ApiFetch): Promise<Schemas["ReminderDispatchDto"]> {
  const { data } = await apiFetch<Schemas["ReminderDispatchDto"]>("/api/v1/integrations/reminders/dispatch", {
    method: "POST",
  });
  return data;
}

export async function listPaymentWebhookEvents(apiFetch: ApiFetch, limit: number): Promise<PaymentWebhookEvent[]> {
  const { data } = await apiFetch<Schemas["PaymentWebhookEventListDto"]>(
    `/api/v1/integrations/payments/webhooks?limit=${limit}`,
  );
  return data.items;
}

/** The public callback URL a payment provider posts to for this branch. */
export function paymentCallbackUrl(origin: string, branchId: string): string {
  return `${origin}/api/v1/webhooks/payments/${encodeURIComponent(branchId)}`;
}

/** Download link for the accounting journal CSV (a plain browser download). */
export const ACCOUNTING_EXPORT_URL = "/api/v1/integrations/accounting/export";
