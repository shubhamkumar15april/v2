"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Send } from "lucide-react";
import { PageHeader } from "@/shared/layout/page-header";
import { ATTENDANCE_MENU, SecondaryLayout } from "@/shared/navigation";
import {
  Button,
  Card,
  CardTitle,
  ConnectorStatusBadge,
  LoadMore,
  Notice,
  ReadSection,
  StatusBadge,
  fieldClass,
  type ForgeStatusTone,
} from "@/shared/ui";
import { useApiPages } from "@/shared/api/use-api-read";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { isDemoMode } from "@/shared/config/mode";
import { formatDateTime, formatStatus } from "@/shared/lib/format";
import { useBranchTimeZone } from "@/shared/lib/use-branch-time-zone";
import { ServerOnlyPage } from "../components/server-only-page";
import { describeSendingHours, sendingHours, type SendingHours } from "../lib/sending-hours";
import { useConnectorStatus } from "../lib/use-connector-status";
import {
  dispatchReminders,
  listMessages,
  saveProvider,
  type ProviderConnector,
  type ReminderJob,
} from "../api/providers";

const TITLE = "Messages";
const SUBTITLE = "Reminders and confirmations to members by SMS, WhatsApp and email";

const TONES: Record<string, ForgeStatusTone> = {
  sent: "active",
  failed: "danger",
  retry_scheduled: "warning",
  queued: "scheduled",
};
const LABELS: Record<string, string> = {
  queued: "Waiting",
  retry_scheduled: "Will retry",
  skipped_opt_out: "Not sent: no consent",
};

/** /messages: the message queue, sending it, and the gateway it goes through. */
export default function MessagesScreen() {
  const read = useApiPages(
    "integrations/messages",
    (api, cursor) => listMessages(api, { limit: 50, cursor }),
    "Could not load the messages.",
  );
  if (isDemoMode())
    return (
      <ServerOnlyPage
        title={TITLE}
        subtitle={SUBTITLE}
        text="Messages are queued and sent in server mode only. The demo never pretends that a message was sent."
      />
    );
  return (
    <div className="space-y-6">
      <PageHeader title={TITLE} subtitle={SUBTITLE} />
      <SecondaryLayout menu={ATTENDANCE_MENU} basePath="/attendance">
        <ReadSection read={read} label="messages" placeholderClassName="min-h-96">
          {({ items, connector }) => {
            return (
              <div className="space-y-6">
                <MessageQueue
                  messages={items}
                  more={<LoadMore read={read} label="Load older messages" />}
                  enabled={connector?.enabled ?? false}
                  hours={sendingHours(connector?.config)}
                  onSent={read.reload}
                />
                <GatewayCard key={connector?.version ?? 0} connector={connector} onSaved={read.reload} />
              </div>
            );
          }}
        </ReadSection>
      </SecondaryLayout>
    </div>
  );
}

function MessageQueue({
  messages,
  more,
  enabled,
  hours,
  onSent,
}: {
  messages: readonly ReminderJob[];
  /** "Load more", under the list. */
  more: React.ReactNode;
  enabled: boolean;
  hours: SendingHours | null;
  onSent: () => Promise<void>;
}) {
  const { apiFetch } = useSession();
  const timeZone = useBranchTimeZone();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const send = async () => {
    setError(null);
    setFeedback(null);
    setBusy(true);
    try {
      const done = await dispatchReminders(apiFetch);
      const problems = done.retried + done.failed;
      const summary = [
        `${done.sent} sent`,
        done.retried > 0 ? `${done.retried} not accepted, will retry` : null,
        done.failed > 0 ? `${done.failed} failed for good` : null,
        done.skipped > 0 ? `${done.skipped} not sent because the member opted out` : null,
      ]
        .filter(Boolean)
        .join(", ");
      if (done.processed + done.skipped === 0) setFeedback("No message is due right now.");
      else if (problems > 0) setError(`${summary}. The reason is shown on each message below.`);
      else setFeedback(`${summary}.`);
      await onSent();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Could not send the messages.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle>Message queue</CardTitle>
          <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
            Waiting messages go out by themselves every five minutes, {describeSendingHours(hours)}. Send due messages
            sends the next 25 now, whatever the time, including any that have waited more than a day. Only members who
            agreed to the channel get one.
          </p>
        </div>
        <Button type="button" loading={busy} disabled={!enabled} onClick={() => void send()}>
          <Send className="h-4 w-4" aria-hidden="true" />
          <span>Send due messages</span>
        </Button>
      </div>
      {!enabled ? (
        <p className="text-sm text-[var(--color-warning-text)]">
          Nothing can be sent until the message gateway below is set up and switched on.
        </p>
      ) : null}
      <Notice tone="error">{error}</Notice>
      <Notice tone="success">{feedback}</Notice>
      {messages.length === 0 ? (
        <p className="text-sm text-[var(--color-text-secondary)]">
          No messages yet. They are added when a member joins, or from{" "}
          <Link href="/renewals" className="font-medium text-[var(--color-accent-text)] hover:underline">
            Renewals
          </Link>
          .
        </p>
      ) : (
        <ul className="divide-y divide-[var(--color-border)] text-sm">
          {messages.map((message) => (
            <li key={message.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div className="min-w-0">
                <p className="font-medium">
                  <Link href={`/members/view?id=${encodeURIComponent(message.memberId)}`} className="hover:underline">
                    {message.memberName}
                  </Link>{" "}
                  <span className="text-[var(--color-text-secondary)]">{message.memberCode}</span>
                </p>
                <p className="text-xs text-[var(--color-text-secondary)]">
                  {formatStatus(message.templateKey)} ·{" "}
                  {message.channel === "sms" ? "SMS" : formatStatus(message.channel)} ·{" "}
                  {formatDateTime(message.sentAt ?? message.createdAt, timeZone)}
                  {message.attemptCount > 0 && message.status !== "sent"
                    ? ` · attempt ${message.attemptCount} of ${message.maxAttempts}`
                    : ""}
                </p>
                {message.lastError && message.status !== "skipped_opt_out" ? (
                  <p className="text-xs break-words text-[var(--color-danger-text)]">{message.lastError}</p>
                ) : null}
              </div>
              <StatusBadge
                tone={TONES[message.status] ?? "neutral"}
                label={LABELS[message.status] ?? formatStatus(message.status)}
              />
            </li>
          ))}
        </ul>
      )}
      {more}
    </Card>
  );
}

function GatewayCard({ connector, onSaved }: { connector?: ProviderConnector; onSaved: () => Promise<void> }) {
  const { user, apiFetch } = useSession();
  const isOwner = user?.role === "owner";
  const status = useConnectorStatus(connector);
  const timeZone = useBranchTimeZone();
  const [url, setUrl] = useState(connector?.endpointUrl ?? "");
  const [secret, setSecret] = useState("");
  const [enabled, setEnabled] = useState(connector?.enabled ?? false);
  const savedHours = sendingHours(connector?.config);
  const [custom, setCustom] = useState(savedHours !== null);
  const [from, setFrom] = useState(savedHours?.from ?? "09:00");
  const [to, setTo] = useState(savedHours?.to ?? "21:00");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (custom && from === to) return setError("The start and end of the sending hours must differ.");
    setBusy(true);
    try {
      await saveProvider(apiFetch, "messaging", {
        provider: connector?.provider ?? "webhook",
        ...(url.trim() ? { endpointUrl: url.trim() } : {}),
        ...(secret.trim() ? { secret: secret.trim() } : {}),
        enabled,
        config: { ...connector?.config, sendFrom: custom ? from : null, sendTo: custom ? to : null },
      });
      await onSaved();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Could not save the message gateway.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <CardTitle>Message gateway</CardTitle>
        <ConnectorStatusBadge status={status} />
      </div>
      <p className="text-sm text-[var(--color-text-secondary)]">
        Forge sends each message to your own relay address in its own signed format. It cannot call Gupshup, Twilio or
        Resend directly: the relay has to pass the message on to them.
      </p>
      <Notice tone="error">{error}</Notice>
      {isOwner ? (
        <form className="space-y-4" onSubmit={(event) => void save(event)}>
          <div>
            <label htmlFor="gateway-url" className="mb-1 block text-xs font-medium">
              Relay address (HTTPS)
            </label>
            <input
              id="gateway-url"
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://relay.yourgym.com/send"
              className={fieldClass}
            />
          </div>
          <div>
            <label htmlFor="gateway-secret" className="mb-1 block text-xs font-medium">
              Signing secret shared with the relay (at least 24 characters)
            </label>
            <input
              id="gateway-secret"
              type="password"
              autoComplete="new-password"
              minLength={24}
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              placeholder={connector?.secretMask ? `Saved: ${connector.secretMask}. Leave blank to keep it.` : ""}
              className={fieldClass}
            />
          </div>
          <div className="grid gap-4 @xl:grid-cols-2">
            <div>
              <label htmlFor="gateway-hours" className="mb-1 block text-xs font-medium">
                When messages go out
              </label>
              <select
                id="gateway-hours"
                value={custom ? "custom" : "any"}
                onChange={(e) => setCustom(e.target.value === "custom")}
                className={fieldClass}
              >
                <option value="any">Any time</option>
                <option value="custom">Custom hours</option>
              </select>
            </div>
            {custom ? (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="gateway-from" className="mb-1 block text-xs font-medium">
                    From
                  </label>
                  <input
                    id="gateway-from"
                    type="time"
                    required
                    value={from}
                    onChange={(e) => setFrom(e.target.value)}
                    className={fieldClass}
                  />
                </div>
                <div>
                  <label htmlFor="gateway-to" className="mb-1 block text-xs font-medium">
                    Until
                  </label>
                  <input
                    id="gateway-to"
                    type="time"
                    required
                    value={to}
                    onChange={(e) => setTo(e.target.value)}
                    className={fieldClass}
                  />
                </div>
              </div>
            ) : null}
          </div>
          {custom ? (
            <p className="text-xs text-[var(--color-text-secondary)]">
              In this branch&apos;s time ({timeZone}). Messages queued outside these hours wait for the next start.
              {from > to ? " These hours run past midnight." : ""}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
              <span>Allow sending</span>
            </label>
            <Button type="submit" loading={busy}>
              Save
            </Button>
          </div>
        </form>
      ) : (
        <p className="text-xs text-[var(--color-text-secondary)]">
          Only an Owner can change the gateway and the sending hours.
        </p>
      )}
    </Card>
  );
}
