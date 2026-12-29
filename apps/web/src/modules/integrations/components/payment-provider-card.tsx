"use client";

// Payments & invoices › Pay now setup: the Razorpay account behind Pay now (API keys), and the messages Razorpay sends back
// (webhook), which record a payment even when nobody has the screen open.
import React, { useState } from "react";
import { Copy, ShieldCheck } from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { OwnerStepUpFields, ownerStepUp } from "@/shared/ui/owner-step-up-fields";
import {
  paymentCallbackUrl,
  type PaymentWebhookEvent,
  type ProviderConnector,
  type ProviderInput,
} from "../api/providers";
import { RazorpayKeyFields } from "./razorpay-connect-form";

/** 32 random bytes as hex: longer than the 24 characters the server asks for. */
export function newWebhookSecret(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function PaymentProviderCard({
  connector,
  events,
  moreEvents,
  canConfigure,
  branchId,
  busy,
  onSave,
}: {
  connector: ProviderConnector | undefined;
  events: readonly PaymentWebhookEvent[];
  /** "Load more", under the payment messages. */
  moreEvents?: React.ReactNode;
  canConfigure: boolean;
  branchId: string | null;
  busy: boolean;
  /** True once saved; the typed secrets are then forgotten. */
  onSave: (input: ProviderInput) => Promise<boolean>;
}) {
  const [keyId, setKeyId] = useState("");
  const [keySecret, setKeySecret] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [enabledChoice, setEnabledChoice] = useState<boolean | null>(null);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [copied, setCopied] = useState<"url" | "secret" | null>(null);
  // A branch connecting for the first time means to use it.
  const enabled = enabledChoice ?? connector?.enabled ?? true;
  const payNowReady = Boolean(connector?.enabled && connector.keyId);
  const callbackUrl =
    branchId && typeof window !== "undefined" ? paymentCallbackUrl(window.location.origin, branchId) : null;
  const copy = (what: "url" | "secret", text: string) =>
    void navigator.clipboard?.writeText(text).then(() => setCopied(what));

  const save = async () => {
    const saved = await onSave({
      provider: "razorpay",
      enabled,
      ...(webhookSecret.trim() ? { secret: webhookSecret.trim() } : {}),
      ...(keyId.trim() ? { keyId: keyId.trim() } : {}),
      ...(keySecret.trim() ? { keySecret: keySecret.trim() } : {}),
      ...ownerStepUp(password, code),
    });
    if (!saved) return;
    setKeyId("");
    setKeySecret("");
    setWebhookSecret("");
    setPassword("");
    setCode("");
    setEnabledChoice(null);
  };

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div>
            <CardTitle>Online payments (Razorpay)</CardTitle>
            <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
              Pay now at the desk by UPI, card, net banking or wallet, recorded by itself.
            </p>
          </div>
        </div>
        <StatusBadge
          tone={payNowReady ? "active" : "neutral"}
          label={payNowReady ? "Pay now is on" : connector?.enabled ? "Payment messages only" : "Not connected"}
        />
      </div>

      <section className="space-y-2" aria-label="API keys">
        <h3 className="text-sm font-semibold">1. API keys: needed for Pay now</h3>
        {connector?.keyId ? (
          <p className="text-xs text-[var(--color-text-secondary)]">
            Saved: <span className="font-mono">{connector.keyId}</span>, secret{" "}
            <span className="font-mono">{connector.keySecretMask}</span>.
            {connector.keyId.startsWith("rzp_test_") ? " This is a test key: no real money moves." : ""}
          </p>
        ) : null}
        {canConfigure ? (
          <RazorpayKeyFields
            idPrefix="m5-pay"
            keyId={keyId}
            keySecret={keySecret}
            onKeyIdChange={setKeyId}
            onKeySecretChange={setKeySecret}
            disabled={busy}
          />
        ) : null}
      </section>

      <section className="space-y-2" aria-label="Payment messages">
        <h3 className="text-sm font-semibold">2. Payment messages (webhook): recommended</h3>
        <p className="text-xs text-[var(--color-text-secondary)]">
          Records a payment even when nobody has the payment screen open. In Razorpay, open Account &amp; Settings ›
          Webhooks, add the address below with the secret, and tick <span className="font-mono">payment_link.paid</span>
          , <span className="font-mono">payment.captured</span>, <span className="font-mono">refund.processed</span> and{" "}
          <span className="font-mono">refund.failed</span>.
        </p>
        {connector?.secretMask ? (
          <p className="text-xs text-[var(--color-text-secondary)]">
            Secret saved: <span className="font-mono">{connector.secretMask}</span>. Leave it empty to keep it.
          </p>
        ) : null}
        {canConfigure && callbackUrl ? (
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 rounded bg-[var(--color-bg-subtle)] px-2.5 py-2 text-xs break-all">
              {callbackUrl}
            </code>
            <Button type="button" size="sm" variant="secondary" onClick={() => copy("url", callbackUrl)}>
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{copied === "url" ? "Copied" : "Copy callback URL"}</span>
            </Button>
          </div>
        ) : canConfigure && branchId ? (
          <p className="rounded-lg border border-[var(--color-warning)]/35 bg-[var(--color-warning-bg)] p-3 text-sm text-[var(--color-warning-text)]">
            Razorpay cannot reach this computer&apos;s address. Open Forge at its live web address (https) and copy the
            callback address from there.
          </p>
        ) : null}
        {canConfigure ? (
          <div>
            <label htmlFor="m5-pay-secret" className="mb-1 block text-xs font-medium">
              Webhook secret (at least 24 characters)
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                id="m5-pay-secret"
                value={webhookSecret}
                disabled={busy}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => {
                  setWebhookSecret(e.target.value);
                  setCopied(null);
                }}
                className="field field-sm min-w-0 flex-1"
              />
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={() => {
                  setWebhookSecret(newWebhookSecret());
                  setCopied(null);
                }}
              >
                Generate
              </Button>
              {webhookSecret ? (
                <Button type="button" size="sm" variant="secondary" onClick={() => copy("secret", webhookSecret)}>
                  {copied === "secret" ? "Copied" : "Copy secret"}
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
      </section>

      {canConfigure ? (
        <>
          <OwnerStepUpFields
            idPrefix="m5-pay"
            password={password}
            totp={code}
            onPasswordChange={setPassword}
            onTotpChange={setCode}
            disabled={busy}
          />
          <div className="flex flex-col items-start gap-3">
            <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 text-xs font-medium">
              <input
                type="checkbox"
                checked={enabled}
                disabled={busy}
                onChange={(e) => setEnabledChoice(e.target.checked)}
              />
              <span>Take payments through Razorpay</span>
            </label>
            <Button type="button" size="sm" loading={busy} onClick={() => void save()}>
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Save Razorpay</span>
            </Button>
          </div>
        </>
      ) : (
        <p className="text-xs text-[var(--color-text-secondary)]">Only an owner can change this.</p>
      )}

      {events.length > 0 ? (
        <ul
          aria-label="Newest payment messages"
          className="space-y-1.5 border-t border-[var(--color-border)] pt-2 text-xs"
        >
          {events.map((event) => (
            <li
              key={event.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded bg-[var(--color-bg-subtle)] px-2.5 py-1.5"
            >
              <span className="min-w-0 font-mono break-all">
                {event.externalEventId} · {event.eventType}
              </span>
              <StatusBadge
                tone={event.reconciliationStatus === "matched" ? "active" : "warning"}
                label={event.reconciliationStatus}
              />
            </li>
          ))}
        </ul>
      ) : null}
      {moreEvents}
    </Card>
  );
}
