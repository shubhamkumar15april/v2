"use client";

import React, { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { OwnerStepUpFields, ownerStepUp } from "@/shared/ui/owner-step-up-fields";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { saveProvider } from "../api/providers";

const inputClass = "field w-full";

/** The two values Razorpay gives an account. The secret is write-only: only its last characters ever come back. */
export function RazorpayKeyFields({
  idPrefix,
  keyId,
  keySecret,
  onKeyIdChange,
  onKeySecretChange,
  disabled,
}: {
  idPrefix: string;
  keyId: string;
  keySecret: string;
  onKeyIdChange: (value: string) => void;
  onKeySecretChange: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="grid gap-3 @xl:grid-cols-2">
      <div>
        <label htmlFor={`${idPrefix}-key-id`} className="mb-1 block text-xs font-medium">
          Razorpay Key ID
        </label>
        <input
          id={`${idPrefix}-key-id`}
          value={keyId}
          disabled={disabled}
          autoComplete="off"
          spellCheck={false}
          placeholder="rzp_live_…"
          onChange={(e) => onKeyIdChange(e.target.value)}
          className={inputClass}
        />
      </div>
      <div>
        <label htmlFor={`${idPrefix}-key-secret`} className="mb-1 block text-xs font-medium">
          Razorpay Key Secret
        </label>
        <input
          id={`${idPrefix}-key-secret`}
          type="password"
          value={keySecret}
          disabled={disabled}
          autoComplete="new-password"
          onChange={(e) => onKeySecretChange(e.target.value)}
          className={inputClass}
        />
      </div>
    </div>
  );
}

/** Connects the branch's Razorpay account in one step. It can sit inside a payment form, so it is not a form itself. */
export function RazorpayConnectForm({
  idPrefix,
  onConnected,
}: {
  idPrefix: string;
  onConnected: () => void | Promise<void>;
}) {
  const { apiFetch } = useSession();
  const [keyId, setKeyId] = useState("");
  const [keySecret, setKeySecret] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const connect = async () => {
    if (!keyId.trim() || !keySecret.trim() || !password) {
      setError("Enter the Key ID, the Key Secret and your Forge password.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await saveProvider(apiFetch, "payment", {
        provider: "razorpay",
        enabled: true,
        keyId: keyId.trim(),
        keySecret: keySecret.trim(),
        ...ownerStepUp(password, code),
      });
      setKeySecret("");
      setPassword("");
      setCode("");
      await onConnected();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Razorpay was not connected. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="space-y-3"
      onKeyDown={(e) => {
        if (e.key !== "Enter" || !(e.target instanceof HTMLInputElement)) return;
        e.preventDefault();
        void connect();
      }}
    >
      <p className="text-xs text-[var(--color-text-secondary)]">
        In your{" "}
        <a
          href="https://dashboard.razorpay.com/"
          target="_blank"
          rel="noopener noreferrer"
          className="font-semibold text-[var(--color-accent-text)] hover:underline"
        >
          Razorpay account
        </a>
        , open Account &amp; Settings › API Keys, generate a key and paste both parts here. A key starting with{" "}
        <span className="font-mono">rzp_test_</span> lets you try it without real money.
      </p>
      <RazorpayKeyFields
        idPrefix={idPrefix}
        keyId={keyId}
        keySecret={keySecret}
        onKeyIdChange={setKeyId}
        onKeySecretChange={setKeySecret}
        disabled={busy}
      />
      <OwnerStepUpFields
        idPrefix={idPrefix}
        passwordLabel="Your Forge password"
        password={password}
        totp={code}
        onPasswordChange={setPassword}
        onTotpChange={setCode}
        disabled={busy}
      />
      {error ? (
        <p role="alert" className="text-sm text-[var(--color-danger-text)]">
          {error}
        </p>
      ) : null}
      <Button type="button" loading={busy} onClick={() => void connect()}>
        <ShieldCheck className="h-4 w-4" aria-hidden="true" />
        <span>Connect Razorpay</span>
      </Button>
      <p className="text-xs text-[var(--color-text-secondary)]">
        Razorpay checks the key before it is saved. The secret is stored encrypted and is never shown again.
      </p>
    </div>
  );
}
