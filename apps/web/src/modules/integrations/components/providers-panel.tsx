"use client";

import React, { useEffect, useState } from "react";
import { Copy, CreditCard, FileSpreadsheet, MailCheck, Send, ShieldCheck } from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { OwnerStepUpFields, ownerStepUp } from "@/shared/ui/owner-step-up-fields";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { isDemoMode } from "@/shared/config/mode";
import {
  ACCOUNTING_EXPORT_URL,
  dispatchReminders,
  listPaymentWebhookEvents,
  listProviders,
  listReminderJobs,
  paymentCallbackUrl,
  saveProvider as saveProviderConnector,
  type ProviderInput,
} from "../api/providers";

interface ProviderItem {
  category: "payment" | "messaging" | "accounting";
  provider: string;
  endpointUrl: string | null;
  secretMask: string | null;
  enabled: boolean;
  lastVerifiedAt: string | null;
  lastError: string | null;
}

interface ReminderJobView {
  id: string;
  memberName: string;
  memberCode: string;
  channel: string;
  templateKey: string;
  recipient: string;
  status: string;
  attemptCount: number;
  providerDeliveryId: string | null;
  lastError: string | null;
}

interface WebhookEventView {
  id: string;
  provider: string;
  externalEventId: string;
  eventType: string;
  amountMinor: number | null;
  currency: string | null;
  reconciliationStatus: string;
  receivedAt: string;
}

export function M5ProvidersPanel({ onChanged }: { onChanged?: () => void }) {
  const demo = isDemoMode();
  const { user, authenticated, branchId, apiFetch } = useSession();
  const isOwner = user?.role === "owner";

  const [providers, setProviders] = useState<ProviderItem[]>([]);
  const [reminders, setReminders] = useState<ReminderJobView[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookEventView[]>([]);
  const [loading, setLoading] = useState(!demo);

  // Forms
  const [payProvider, setPayProvider] = useState("razorpay");
  const [paySecret, setPaySecret] = useState("");
  const [payEnabled, setPayEnabled] = useState(false);
  const [ownerPassword, setOwnerPassword] = useState("");
  const [ownerTotp, setOwnerTotp] = useState("");

  const [msgProvider, setMsgProvider] = useState("webhook");
  const [msgUrl, setMsgUrl] = useState("");
  const [msgSecret, setMsgSecret] = useState("");
  const [msgEnabled, setMsgEnabled] = useState(false);

  const [accProvider, setAccProvider] = useState("tally_gst");
  const [accEnabled, setAccEnabled] = useState(false);

  const [busyCategory, setBusyCategory] = useState<string | null>(null);
  const [dispatching, setDispatching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    void Promise.all([
      listProviders(apiFetch).then((items) => ({ items: items as ProviderItem[] })),
      listReminderJobs(apiFetch, 15).catch(() => [] as ReminderJobView[]),
      listPaymentWebhookEvents(apiFetch, 15).catch(() => [] as WebhookEventView[]),
    ])
      .then(([p, reminderItems, webhookItems]) => {
        if (!active) return;
        setProviders(p.items);
        setReminders(reminderItems);
        setWebhooks(webhookItems);

        const pay = p.items.find((x) => x.category === "payment");
        if (pay) {
          setPayProvider(pay.provider);
          setPayEnabled(pay.enabled);
        }
        const msg = p.items.find((x) => x.category === "messaging");
        if (msg) {
          setMsgProvider(msg.provider);
          setMsgUrl(msg.endpointUrl ?? "");
          setMsgEnabled(msg.enabled);
        }
        const acc = p.items.find((x) => x.category === "accounting");
        if (acc) {
          setAccProvider(acc.provider);
          setAccEnabled(acc.enabled);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load external providers.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, demo]);

  if (demo) {
    return (
      <Card className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <CardTitle>Payment gateways, messaging &amp; accounting export</CardTitle>
          <StatusBadge tone="neutral" label="Server Mode only" />
        </div>
        <p className="text-xs text-[var(--color-text-secondary)]">
          External payment webhook secrets, SMS/WhatsApp/email dispatch queues, and accounting exports are configured
          and audited live in Server Mode.
        </p>
      </Card>
    );
  }

  const saveProvider = async (category: "payment" | "messaging" | "accounting", body: ProviderInput) => {
    setError(null);
    setFeedback(null);
    setBusyCategory(category);
    try {
      const item = (await saveProviderConnector(apiFetch, category, body)) as ProviderItem;
      setProviders((prev) => [item, ...prev.filter((p) => p.category !== category)]);
      if (category === "payment") {
        setPaySecret("");
        setOwnerPassword("");
        setOwnerTotp("");
      }
      if (category === "messaging") setMsgSecret("");
      setFeedback(`Saved ${category} connector (${item.enabled ? "Connected" : "Disabled"}).`);
      onChanged?.();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : `Failed to update ${category} connector.`);
    } finally {
      setBusyCategory(null);
    }
  };

  const handleDispatchReminders = async () => {
    setError(null);
    setFeedback(null);
    setDispatching(true);
    try {
      const data = await dispatchReminders(apiFetch);
      setFeedback(`Dispatched ${data.processed} due reminder(s): ${data.sent} sent, ${data.retried} scheduled retry.`);
      setReminders(await listReminderJobs(apiFetch, 15));
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to dispatch reminder queue.");
    } finally {
      setDispatching(false);
    }
  };

  const payItem = providers.find((x) => x.category === "payment");
  const msgItem = providers.find((x) => x.category === "messaging");
  const accItem = providers.find((x) => x.category === "accounting");

  return (
    <div className="space-y-4">
      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-xs text-[var(--color-danger-text)]"
        >
          {error}
        </p>
      ) : null}
      {feedback ? (
        <p
          role="status"
          className="rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-3 text-xs text-[var(--color-success-text)]"
        >
          {feedback}
        </p>
      ) : null}

      {loading ? (
        <Card>
          <div className="h-24 animate-pulse rounded-xl bg-[var(--color-bg-subtle)]" />
        </Card>
      ) : (
        <>
          {/* Payment Provider + Webhook Ingestion */}
          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CreditCard className="h-4 w-4 text-[var(--color-accent-text)]" aria-hidden="true" />
                <div>
                  <CardTitle>Payment provider</CardTitle>
                  <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                    Automated payment collection sync and instant open-invoice settlement.
                  </p>
                </div>
              </div>
              <StatusBadge
                tone={payItem?.enabled ? "active" : "neutral"}
                label={payItem?.enabled ? "Connected" : "Not connected"}
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="m5-pay-provider" className="mb-1 block text-xs font-medium">
                  Provider
                </label>
                <select
                  id="m5-pay-provider"
                  value={payProvider}
                  disabled={!isOwner}
                  onChange={(e) => setPayProvider(e.target.value)}
                  className="min-h-10 w-full rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs"
                >
                  <option value="razorpay">Razorpay</option>
                </select>
              </div>
              <div>
                <label htmlFor="m5-pay-secret" className="mb-1 block text-xs font-medium">
                  Razorpay Webhook Secret (min 24 chars) {payItem?.secretMask ? `(${payItem.secretMask})` : ""}
                </label>
                <input
                  id="m5-pay-secret"
                  type="password"
                  value={paySecret}
                  disabled={!isOwner}
                  onChange={(e) => setPaySecret(e.target.value)}
                  placeholder={
                    payItem?.secretMask ? "Enter a new 24+ char secret to rotate…" : "Enter 24+ char signing secret…"
                  }
                  className="min-h-10 w-full rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 font-mono text-xs"
                />
              </div>
            </div>

            {isOwner ? (
              <OwnerStepUpFields
                idPrefix="m5-pay"
                password={ownerPassword}
                totp={ownerTotp}
                onPasswordChange={setOwnerPassword}
                onTotpChange={setOwnerTotp}
              />
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium">
                  <input
                    type="checkbox"
                    checked={payEnabled}
                    disabled={!isOwner}
                    onChange={(e) => setPayEnabled(e.target.checked)}
                  />
                  <span>Enable automated payment sync</span>
                </label>
                {isOwner && payItem?.enabled && branchId ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      const url = paymentCallbackUrl(window.location.origin, branchId);
                      void navigator.clipboard?.writeText(url).then(() => {
                        setFeedback("Copied branch payment callback URL to clipboard.");
                      });
                    }}
                  >
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Copy callback URL</span>
                  </Button>
                ) : null}
              </div>
              {isOwner ? (
                <Button
                  type="button"
                  size="sm"
                  loading={busyCategory === "payment"}
                  onClick={() =>
                    void saveProvider("payment", {
                      provider: payProvider,
                      ...(paySecret.trim() ? { secret: paySecret.trim() } : {}),
                      enabled: payEnabled,
                      ...ownerStepUp(ownerPassword, ownerTotp),
                    })
                  }
                >
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Save payment provider</span>
                </Button>
              ) : null}
            </div>

            {webhooks.length > 0 ? (
              <ul className="space-y-1.5 border-t border-[var(--color-border)] pt-2 text-xs">
                {webhooks.slice(0, 8).map((wh) => (
                  <li
                    key={wh.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded bg-[var(--color-bg-subtle)] px-2.5 py-1.5"
                  >
                    <span className="font-mono">
                      {wh.externalEventId} · {wh.eventType}
                    </span>
                    <StatusBadge
                      tone={wh.reconciliationStatus === "matched" ? "active" : "warning"}
                      label={wh.reconciliationStatus}
                    />
                  </li>
                ))}
              </ul>
            ) : null}
          </Card>

          {/* Messaging & Durable Reminders */}
          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MailCheck className="h-4 w-4 text-[var(--color-accent-text)]" aria-hidden="true" />
                <div>
                  <CardTitle>SMS / WhatsApp / email &amp; durable reminder queue</CardTitle>
                  <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                    Respects per-member opt-in consent, persists retries with exponential backoff, and records provider
                    delivery IDs.
                  </p>
                </div>
              </div>
              <StatusBadge
                tone={msgItem?.enabled ? "active" : "neutral"}
                label={msgItem?.enabled ? "Connected" : "Not connected"}
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label htmlFor="m5-msg-provider" className="mb-1 block text-xs font-medium">
                  Channel Gateway
                </label>
                <select
                  id="m5-msg-provider"
                  value={msgProvider}
                  disabled={!isOwner}
                  onChange={(e) => setMsgProvider(e.target.value)}
                  className="min-h-10 w-full rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs"
                >
                  <option value="webhook">HTTPS Messaging Relay</option>
                  <option value="gupshup">Gupshup WhatsApp/SMS</option>
                  <option value="twilio">Twilio</option>
                  <option value="resend">Resend Email</option>
                </select>
              </div>
              <div>
                <label htmlFor="m5-msg-url" className="mb-1 block text-xs font-medium">
                  HTTPS Endpoint URL
                </label>
                <input
                  id="m5-msg-url"
                  type="url"
                  value={msgUrl}
                  disabled={!isOwner}
                  onChange={(e) => setMsgUrl(e.target.value)}
                  placeholder="https://relay.yourgym.com/send"
                  className="min-h-10 w-full rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs"
                />
              </div>
              <div>
                <label htmlFor="m5-msg-secret" className="mb-1 block text-xs font-medium">
                  Bearer Token / Key {msgItem?.secretMask ? `(${msgItem.secretMask})` : ""}
                </label>
                <input
                  id="m5-msg-secret"
                  type="password"
                  value={msgSecret}
                  disabled={!isOwner}
                  onChange={(e) => setMsgSecret(e.target.value)}
                  placeholder={msgItem?.secretMask ? "Leave blank to keep…" : "Enter bearer secret…"}
                  className="min-h-10 w-full rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 font-mono text-xs"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium">
                <input
                  type="checkbox"
                  checked={msgEnabled}
                  disabled={!isOwner}
                  onChange={(e) => setMsgEnabled(e.target.checked)}
                />
                <span>Enable messaging dispatch</span>
              </label>
              <div className="flex flex-wrap gap-2">
                {msgItem?.enabled ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    loading={dispatching}
                    onClick={() => void handleDispatchReminders()}
                  >
                    <Send className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Dispatch Due Queue</span>
                  </Button>
                ) : null}
                {isOwner ? (
                  <Button
                    type="button"
                    size="sm"
                    loading={busyCategory === "messaging"}
                    onClick={() =>
                      void saveProvider("messaging", {
                        provider: msgProvider,
                        ...(msgUrl.trim() ? { endpointUrl: msgUrl.trim() } : {}),
                        ...(msgSecret.trim() ? { secret: msgSecret.trim() } : {}),
                        enabled: msgEnabled,
                      })
                    }
                  >
                    <span>Save messaging gateway</span>
                  </Button>
                ) : null}
              </div>
            </div>

            {reminders.length > 0 ? (
              <ul className="space-y-1.5 border-t border-[var(--color-border)] pt-2 text-xs">
                {reminders.slice(0, 8).map((rem) => (
                  <li
                    key={rem.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded bg-[var(--color-bg-subtle)] px-2.5 py-1.5"
                  >
                    <span>
                      {rem.memberName} · {rem.memberCode} ({rem.channel.toUpperCase()}) · {rem.templateKey}
                    </span>
                    <StatusBadge
                      tone={rem.status === "sent" ? "active" : rem.status === "failed" ? "danger" : "neutral"}
                      label={rem.status}
                    />
                  </li>
                ))}
              </ul>
            ) : null}
          </Card>

          {/* Accounting Export Profile */}
          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="h-4 w-4 text-[var(--color-accent-text)]" aria-hidden="true" />
                <div>
                  <CardTitle>Accounting export profile</CardTitle>
                  <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                    Configure accountant ledger CSV profiles with RFC-4180 formula protection &amp; audit logging.
                  </p>
                </div>
              </div>
              <StatusBadge
                tone={accItem?.enabled ? "active" : "neutral"}
                label={accItem?.enabled ? "Connected" : "Not connected"}
              />
            </div>

            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="min-w-52 flex-1">
                <label htmlFor="m5-acc-profile" className="mb-1 block text-xs font-medium">
                  Accountant Format Profile
                </label>
                <select
                  id="m5-acc-profile"
                  value={accProvider}
                  disabled={!isOwner}
                  onChange={(e) => setAccProvider(e.target.value)}
                  className="min-h-10 w-full rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs"
                >
                  <option value="tally_gst">TallyPrime GST Voucher CSV</option>
                  <option value="zoho_books">Zoho Books Journal CSV</option>
                  <option value="xero_csv">Xero Statement CSV</option>
                </select>
              </div>
              <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 text-xs font-medium">
                <input
                  type="checkbox"
                  checked={accEnabled}
                  disabled={!isOwner}
                  onChange={(e) => setAccEnabled(e.target.checked)}
                />
                <span>Profile enabled</span>
              </label>
              <div className="flex flex-wrap gap-2">
                {isOwner && accItem?.enabled ? (
                  <Button asChild size="sm" variant="secondary">
                    <a href={ACCOUNTING_EXPORT_URL} download>
                      Download Journal CSV
                    </a>
                  </Button>
                ) : null}
                {isOwner ? (
                  <Button
                    type="button"
                    size="sm"
                    loading={busyCategory === "accounting"}
                    onClick={() =>
                      void saveProvider("accounting", {
                        provider: accProvider,
                        enabled: accEnabled,
                      })
                    }
                  >
                    <span>Save accounting profile</span>
                  </Button>
                ) : null}
              </div>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
