"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, MessageSquare } from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { EmptyState } from "@/shared/ui/empty-state";
import { StatusBadge, invoicePaymentStatus } from "@/shared/ui/status-badge";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/shared/config/mode";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { formatDate } from "@/shared/lib/format";
import { updateMessagingConsent } from "../../api/members";
import {
  MEMBERSHIP_ACTIVATED_TEMPLATE,
  activationMessageKey,
  activationMessageText,
  getMessagingConsent,
  queueMemberMessage,
  type MessageChannel,
} from "../../api/join";
import { useMemberAccount } from "./join-account";
import {
  JoinAlert,
  JoinFrame,
  JoinLoading,
  JoinSuspense,
  joinHref,
  joinInputClass,
  joinLabelClass,
  useJoinMember,
  useJoinParams,
} from "./join-flow";

type Consent = { smsOptIn: boolean; whatsappOptIn: boolean; emailOptIn: boolean };

const CHANNELS: readonly { id: MessageChannel; label: string; consentKey: keyof Consent }[] = [
  { id: "sms", label: "SMS", consentKey: "smsOptIn" },
  { id: "whatsapp", label: "WhatsApp", consentKey: "whatsappOptIn" },
  { id: "email", label: "Email", consentKey: "emailOptIn" },
];

type Outcome = "queued" | "skipped_opt_out" | "deduplicated";

const OUTCOME_TEXT: Record<Outcome, { tone: "active" | "warning" | "neutral"; label: string; detail: string }> = {
  queued: {
    tone: "active",
    label: "Queued",
    detail: "The message is in the reminder queue and goes out when the messaging connector next sends.",
  },
  skipped_opt_out: {
    tone: "warning",
    label: "Skipped: no consent",
    detail: "Recorded but not sent: the member has not agreed to messages on this channel.",
  },
  deduplicated: {
    tone: "neutral",
    label: "Already queued",
    detail: "This plan's message was already queued on this channel, so it was not added twice.",
  },
};

function JoinNotifyContent() {
  const router = useRouter();
  const params = useJoinParams();
  const demo = isDemoMode();
  const { authenticated, apiFetch, branchId } = useSession();
  const { state: demoState, setMessagingConsent, queueReminder } = useDemoStore();
  const { member, error: memberError } = useJoinMember(params.memberId);
  const { account, error: accountError } = useMemberAccount(params.memberId);

  const [serverConsent, setServerConsent] = useState<{ memberId: string; consent: Consent } | null>(null);
  const [channel, setChannel] = useState<MessageChannel | null>(null);
  const [recordConsent, setRecordConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  useEffect(() => {
    if (demo || !authenticated || !params.memberId) return;
    let active = true;
    getMessagingConsent(apiFetch, params.memberId)
      .then((c) => {
        if (active)
          setServerConsent({
            memberId: params.memberId,
            consent: { smsOptIn: c.smsOptIn, whatsappOptIn: c.whatsappOptIn, emailOptIn: c.emailOptIn },
          });
      })
      .catch(() => {
        if (active)
          setServerConsent({
            memberId: params.memberId,
            consent: { smsOptIn: false, whatsappOptIn: false, emailOptIn: false },
          });
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, branchId, demo, params.memberId]);

  const demoConsent = useMemo<Consent | null>(() => {
    if (!demo) return null;
    const row = (demoState.messagingConsents ?? []).find((c) => c.memberId === params.memberId);
    return {
      smsOptIn: row?.smsOptIn ?? false,
      whatsappOptIn: row?.whatsappOptIn ?? false,
      emailOptIn: row?.emailOptIn ?? false,
    };
  }, [demo, demoState.messagingConsents, params.memberId]);

  const consent = demo ? demoConsent : serverConsent?.memberId === params.memberId ? serverConsent.consent : null;
  const membership = account?.memberships.find((m) => m.id === params.membershipId) ?? null;
  const invoice = account?.invoices.find((i) => i.id === params.invoiceId) ?? null;
  const paymentLabel = invoice ? invoicePaymentStatus(invoice.status, invoice.outstandingMinor).label : null;
  // Default to the first channel the member agreed to; with none, SMS (the choice is the desk's).
  const effectiveChannel: MessageChannel = channel ?? CHANNELS.find((c) => consent?.[c.consentKey])?.id ?? "sms";
  const channelInfo = CHANNELS.find((c) => c.id === effectiveChannel) ?? CHANNELS[0]!;
  const optedIn = Boolean(consent?.[channelInfo.consentKey]);
  const recipient = effectiveChannel === "email" ? member?.email : member?.phone;
  const text =
    member && membership
      ? activationMessageText(
          {
            firstName: member.firstName,
            planName: membership.planName,
            startDate: membership.startDate,
            endDate: membership.endDate,
            invoiceNumber: invoice?.number ?? null,
            paymentLabel,
          },
          (iso) => formatDate(iso),
        )
      : "";

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!member || !membership || !consent) return;
    setError(null);
    setBusy(true);
    const nextConsent = recordConsent && !optedIn ? { ...consent, [channelInfo.consentKey]: true } : null;
    const payload = {
      text,
      memberName: member.displayName,
      planName: membership.planName,
      startDate: membership.startDate,
      endDate: membership.endDate,
      invoiceNumber: invoice?.number ?? null,
      paymentStatus: paymentLabel,
    };
    const input = {
      memberId: member.id,
      channel: effectiveChannel,
      templateKey: MEMBERSHIP_ACTIVATED_TEMPLATE,
      idempotencyKey: activationMessageKey(membership.id, effectiveChannel),
      payload,
    };
    try {
      if (demo) {
        if (nextConsent) {
          const saved = setMessagingConsent(member.id, { ...nextConsent, source: "enrollment_desk" });
          if (!saved.ok) {
            setError(saved.error ?? "Could not save the consent.");
            return;
          }
        }
        const res = queueReminder(input);
        if (!res.ok || !res.data) {
          setError(res.error ?? "Could not queue the message.");
          return;
        }
        setOutcome(res.data.deduplicated ? "deduplicated" : res.data.status);
      } else {
        if (nextConsent) {
          await updateMessagingConsent(apiFetch, member.id, { ...nextConsent, source: "enrollment_desk" });
          setServerConsent({ memberId: member.id, consent: nextConsent });
        }
        const res = await queueMemberMessage(apiFetch, input);
        setOutcome(res.deduplicated ? "deduplicated" : res.status === "queued" ? "queued" : "skipped_opt_out");
      }
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Could not queue the message.");
    } finally {
      setBusy(false);
    }
  };

  if (!params.memberId || !params.membershipId) {
    return (
      <JoinFrame step="message" params={params} title="Message member">
        <EmptyState
          title="No plan in this flow"
          description="The activation message is sent after a plan is saved."
          action={
            <Button asChild size="sm">
              <Link href="/members/new">Enroll and pay</Link>
            </Button>
          }
        />
      </JoinFrame>
    );
  }

  const outcomeText = outcome ? OUTCOME_TEXT[outcome] : null;

  return (
    <JoinFrame
      step="message"
      params={params}
      title="Message member"
      subtitle="Tell the member their plan is active."
      member={member}
      status={outcomeText ? <StatusBadge tone={outcomeText.tone} label={outcomeText.label} /> : null}
    >
      {memberError ? <JoinAlert>{memberError}</JoinAlert> : null}
      {accountError ? <JoinAlert>{accountError}</JoinAlert> : null}
      {error ? <JoinAlert>{error}</JoinAlert> : null}

      {!member || !account || !consent ? (
        <JoinLoading label="Loading member and plan..." />
      ) : !membership ? (
        <JoinAlert>The plan saved in this flow was not found on the member&apos;s account.</JoinAlert>
      ) : (
        <form onSubmit={handleSend} className="grid gap-6 @5xl:grid-cols-12">
          <Card className="space-y-4 @5xl:col-span-8">
            <div className="flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-[var(--color-accent-text)]" aria-hidden="true" />
              <CardTitle>Plan is active</CardTitle>
            </div>
            <div className="grid gap-3 @xl:grid-cols-2">
              <div>
                <label htmlFor="join-msg-channel" className={joinLabelClass}>
                  Channel
                </label>
                <select
                  id="join-msg-channel"
                  value={effectiveChannel}
                  disabled={outcome != null}
                  onChange={(e) => {
                    setChannel(e.target.value as MessageChannel);
                    setRecordConsent(false);
                  }}
                  className={joinInputClass}
                >
                  {CHANNELS.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                      {consent[c.consentKey] ? " (agreed)" : ""}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <p className={joinLabelClass}>Recipient</p>
                <p className="min-h-10 py-2 text-sm tabular-nums">
                  {recipient || (
                    <span className="text-[var(--color-danger-text)]">
                      No {effectiveChannel === "email" ? "email address" : "phone number"} on file
                    </span>
                  )}
                </p>
              </div>
            </div>
            <div>
              <p className={joinLabelClass}>Message</p>
              <p className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-sm">
                {text}
              </p>
            </div>
            {!optedIn && outcome == null ? (
              <div className="space-y-2 rounded-lg border border-[var(--color-warning)]/35 bg-[var(--color-warning-bg)] p-3 text-xs text-[var(--color-warning-text)]">
                <p>
                  The member has not agreed to {channelInfo.label} messages. Without consent the message is recorded as
                  skipped, not sent.
                </p>
                <label className="flex items-center gap-2 font-medium">
                  <input
                    type="checkbox"
                    checked={recordConsent}
                    onChange={(e) => setRecordConsent(e.target.checked)}
                    className="h-4 w-4"
                  />
                  The member agreed at the desk to receive {channelInfo.label} messages
                </label>
              </div>
            ) : null}
            {outcomeText ? (
              <p role="status" className="rounded-xl border border-[var(--color-border)] p-3 text-sm">
                <strong>{outcomeText.label}.</strong> {outcomeText.detail}
              </p>
            ) : null}
          </Card>

          <Card className="space-y-4 self-start @5xl:col-span-4">
            <CardTitle className="text-sm">Plan</CardTitle>
            <dl className="space-y-2 text-xs">
              {(
                [
                  ["Plan", membership.planName],
                  ["Period", `${formatDate(membership.startDate)} – ${formatDate(membership.endDate)}`],
                  ["Invoice", invoice ? `${invoice.number} · ${paymentLabel}` : "—"],
                ] as const
              ).map(([term, value]) => (
                <div
                  key={term}
                  className="flex items-center justify-between gap-3 border-b border-[var(--color-border)] pb-2"
                >
                  <dt className="text-[var(--color-text-secondary)]">{term}</dt>
                  <dd className="text-right font-medium text-[var(--color-text-primary)]">{value}</dd>
                </div>
              ))}
            </dl>
            <div className="flex flex-wrap justify-between gap-2">
              <Button asChild variant="secondary">
                <Link href={joinHref("invoice", params)}>
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  <span>Back to invoice</span>
                </Link>
              </Button>
              {outcome ? (
                <Button type="button" onClick={() => router.push(joinHref("account", { ...params, message: outcome }))}>
                  <span>Account history</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <Button asChild variant="secondary">
                    <Link href={joinHref("account", { ...params, message: "skipped" })}>Skip message</Link>
                  </Button>
                  <Button type="submit" disabled={busy || !recipient}>
                    {busy ? "Saving..." : "Queue message"}
                  </Button>
                </div>
              )}
            </div>
          </Card>
        </form>
      )}
    </JoinFrame>
  );
}

/** /enroll/notify?memberId=…&membershipId=…: step 5, queues the "plan is active" message. */
export default function JoinNotifyScreen() {
  return (
    <JoinSuspense>
      <JoinNotifyContent />
    </JoinSuspense>
  );
}
