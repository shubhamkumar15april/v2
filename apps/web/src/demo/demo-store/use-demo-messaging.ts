import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import type { DemoActionResult, DemoReminderResult } from "./context";
import type { DemoMessagingConsent, DemoReminder, DemoReminderChannel, DemoState } from "../types";

/** Message consent and queued reminders. */
export function useDemoMessaging(state: DemoState, setState: Dispatch<SetStateAction<DemoState>>) {
  // Consent and reminders written in this tick, read by queueReminder before React re-renders (the join flow records
  // the desk consent and queues the message in one click).
  const messagingRef = useRef({ consents: state.messagingConsents ?? [], reminders: state.reminders ?? [] });
  useEffect(() => {
    messagingRef.current = { consents: state.messagingConsents ?? [], reminders: state.reminders ?? [] };
  }, [state.messagingConsents, state.reminders]);

  const setMessagingConsent = useCallback(
    (
      memberId: string,
      consent: { smsOptIn: boolean; whatsappOptIn: boolean; emailOptIn: boolean; source: string },
    ): DemoActionResult<DemoMessagingConsent> => {
      if (!state.members.some((m) => m.id === memberId)) return { ok: false, error: "Member not found." };
      const row: DemoMessagingConsent = {
        memberId,
        smsOptIn: consent.smsOptIn,
        whatsappOptIn: consent.whatsappOptIn,
        emailOptIn: consent.emailOptIn,
        updatedSource: consent.source,
        updatedAt: new Date().toISOString(),
      };
      messagingRef.current = {
        ...messagingRef.current,
        consents: [...messagingRef.current.consents.filter((c) => c.memberId !== memberId), row],
      };
      setState((prev) => ({
        ...prev,
        messagingConsents: [...(prev.messagingConsents ?? []).filter((c) => c.memberId !== memberId), row],
      }));
      return { ok: true, data: row };
    },
    [state.members, setState],
  );

  const queueReminder = useCallback(
    (input: {
      memberId: string;
      channel: DemoReminderChannel;
      templateKey: string;
      idempotencyKey: string | null;
      payload: Record<string, unknown>;
    }): DemoActionResult<DemoReminderResult> => {
      const member = state.members.find((m) => m.id === input.memberId);
      if (!member) return { ok: false, error: "Member not found." };
      if (member.status === "anonymized") return { ok: false, error: "Cannot send reminders to an anonymized member." };
      if (
        input.idempotencyKey &&
        messagingRef.current.reminders.some((r) => r.idempotencyKey === input.idempotencyKey)
      ) {
        return { ok: true, data: { deduplicated: true } };
      }
      const consent = messagingRef.current.consents.find((c) => c.memberId === member.id);
      const optedIn =
        input.channel === "sms"
          ? Boolean(consent?.smsOptIn)
          : input.channel === "whatsapp"
            ? Boolean(consent?.whatsappOptIn)
            : Boolean(consent?.emailOptIn);
      const recipient = input.channel === "email" ? (member.email ?? "") : (member.phone ?? "");
      if (!recipient) {
        return {
          ok: false,
          error: `Member does not have a ${input.channel === "email" ? "valid email address" : "phone number"} on file.`,
        };
      }
      const reminder: DemoReminder = {
        id: `rem_${Date.now()}`,
        memberId: member.id,
        channel: input.channel,
        templateKey: input.templateKey,
        recipient,
        status: optedIn ? "queued" : "skipped_opt_out",
        payload: input.payload,
        idempotencyKey: input.idempotencyKey,
        createdAt: new Date().toISOString(),
      };
      messagingRef.current = { ...messagingRef.current, reminders: [reminder, ...messagingRef.current.reminders] };
      setState((prev) => ({ ...prev, reminders: [reminder, ...(prev.reminders ?? [])] }));
      return {
        ok: true,
        data: { deduplicated: false, id: reminder.id, status: reminder.status, optedIn, recipient },
      };
    },
    [state.members, setState],
  );

  return { setMessagingConsent, queueReminder };
}
