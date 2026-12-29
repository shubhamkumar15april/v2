// Integrations API: payment and messaging connectors, the reminder queue and payment webhook events.
import type { components } from "@/generated/api-schema";
import { toQueryString } from "@/shared/api/query";
import type { ApiFetch } from "@/shared/auth/session-context";

type Schemas = components["schemas"];
export type ProviderCategory = "payment" | "messaging";
type Connectors = Schemas["ProviderConnectorListDto"];
export type ProviderConnector = Schemas["ProviderConnectorDto"];
export type ReminderJob = Schemas["ReminderJobDto"];
export type PaymentWebhookEvent = Schemas["PaymentWebhookEventDto"];

export interface ProviderInput {
  provider: string;
  endpointUrl?: string;
  secret?: string;
  /** Razorpay API keys, for taking payments; the server checks them with Razorpay before saving. */
  keyId?: string;
  keySecret?: string;
  enabled: boolean;
  /** Replaces the stored settings; for messaging, `sendFrom` and `sendTo`. */
  config?: Record<string, unknown>;
  /** Payment connector changes need Owner step-up. */
  currentPassword?: string;
  totpCode?: string;
  recoveryCode?: string;
}

/** One page of a list that comes with its connector; only the first page carries the connector. */
export interface ConnectorPage<Row> {
  items: Row[];
  nextCursor: string | null;
  connector: ProviderConnector | undefined;
}

const readConnectors = async (apiFetch: ApiFetch, query: Record<string, string | number | null | undefined>) =>
  (await apiFetch<Connectors>(`/api/v1/integrations/providers${toQueryString(query)}`)).data;

/** The message gateway and the messages to members, newest first. */
export async function listMessages(
  apiFetch: ApiFetch,
  { cursor, limit }: { cursor?: string | null; limit: number },
): Promise<ConnectorPage<ReminderJob>> {
  const data = await readConnectors(apiFetch, { limit, remindersCursor: cursor });
  const connector = data.items.find((item) => item.category === "messaging");
  return { items: data.reminders, nextCursor: data.nextRemindersCursor, connector };
}

/** The Razorpay connection and the payment messages it sent, newest first. */
export async function listPaymentEvents(
  apiFetch: ApiFetch,
  { cursor, limit }: { cursor?: string | null; limit: number },
): Promise<ConnectorPage<PaymentWebhookEvent>> {
  const data = await readConnectors(apiFetch, { limit, eventsCursor: cursor });
  const connector = data.items.find((item) => item.category === "payment");
  return { items: data.paymentEvents, nextCursor: data.nextEventsCursor, connector };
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

export async function dispatchReminders(apiFetch: ApiFetch): Promise<Schemas["ReminderDispatchDto"]> {
  const { data } = await apiFetch<Schemas["ReminderDispatchDto"]>("/api/v1/integrations/reminders/dispatch", {
    method: "POST",
  });
  return data;
}

/**
 * The public callback URL a payment provider posts to for this branch. Null when Forge is open at an address only this
 * computer or network knows (http, localhost): the provider could never reach it.
 */
export function paymentCallbackUrl(origin: string, branchId: string): string | null {
  const { protocol, hostname } = new URL(origin);
  if (protocol !== "https:" || !hostname.includes(".") || /^[\d.]+$/.test(hostname)) return null;
  return `${origin}/api/v1/webhooks/payments/${encodeURIComponent(branchId)}`;
}
