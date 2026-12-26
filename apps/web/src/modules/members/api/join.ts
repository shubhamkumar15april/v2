// Join flow API: the member-message step at the end of enrollment. The message goes through the existing reminder
// queue (POST /integrations/reminders); no provider is called here. A member without consent for the channel gets a
// "skipped_opt_out" row instead, which the step shows.
import type { components } from "@/generated/api-schema";
import type { ApiFetch } from "@/shared/auth/session-context";

type Schemas = components["schemas"];
export type MessagingConsent = Schemas["MessagingConsentDto"];
export type MessageChannel = "sms" | "whatsapp" | "email";

/** Template key of the "your plan is active" message the join flow queues. */
export const MEMBERSHIP_ACTIVATED_TEMPLATE = "membership_activated";

export type QueuedMessage =
  { deduplicated: false; id: string; status: string; optedIn: boolean; recipient: string } | { deduplicated: true };

export async function getMessagingConsent(apiFetch: ApiFetch, memberId: string): Promise<MessagingConsent> {
  const { data } = await apiFetch<Schemas["MemberDetailDto"]>(`/api/v1/members/${encodeURIComponent(memberId)}`, {
    fresh: true,
  });
  return data.messagingConsent;
}

export interface MemberMessageInput {
  memberId: string;
  channel: MessageChannel;
  templateKey: string;
  /** One message per membership and channel: a repeat of the same key is answered as deduplicated. */
  idempotencyKey: string;
  payload: Record<string, unknown>;
}

export async function queueMemberMessage(apiFetch: ApiFetch, input: MemberMessageInput): Promise<QueuedMessage> {
  const { data } = await apiFetch<Schemas["ReminderQueuedDto"] | Schemas["ReminderDeduplicatedDto"]>(
    "/api/v1/integrations/reminders",
    { method: "POST", body: input },
  );
  // 201 queues a row; 200 answers a repeat of the same idempotency key.
  if ("deduplicated" in data) return { deduplicated: true };
  return { deduplicated: false, ...data };
}

/** Idempotency key of the activation message for one membership on one channel. */
export function activationMessageKey(membershipId: string, channel: MessageChannel): string {
  return `membership-activated:${membershipId}:${channel}`;
}

export interface ActivationMessageFacts {
  firstName: string;
  planName: string;
  startDate: string;
  endDate: string;
  invoiceNumber: string | null;
  /** "Paid", "Partly paid" or "Due", as the invoice step showed it. */
  paymentLabel: string | null;
}

/** The text the member receives (the template's preview; the connector renders the real message). */
export function activationMessageText(facts: ActivationMessageFacts, formatDate: (iso: string) => string): string {
  const name = facts.firstName.trim() || "there";
  const invoice =
    facts.invoiceNumber && facts.paymentLabel
      ? ` Invoice ${facts.invoiceNumber} is ${facts.paymentLabel.toLowerCase()}.`
      : "";
  return `Welcome, ${name}! Your ${facts.planName} plan is active from ${formatDate(facts.startDate)} to ${formatDate(facts.endDate)}.${invoice}`;
}
