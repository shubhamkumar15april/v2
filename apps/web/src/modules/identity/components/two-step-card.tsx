"use client";

import React, { useState } from "react";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { Button } from "@/shared/ui/button";
import { Card, CardTitle } from "@/shared/ui/card";
import { ConfirmedForm } from "@/shared/ui/confirmed-form";
import { QrImage } from "@/shared/ui/qr-image";
import { RequiredMark } from "@/shared/ui/required-mark";
import { StatusBadge } from "@/shared/ui/status-badge";
import { disableMfa, replaceRecoveryCodes, startMfaSetup, verifyMfa, type MfaSetup } from "../api/auth";

const messageOf = (cause: unknown, otherwise: string) => (cause instanceof ApiProblemError ? cause.message : otherwise);

function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div
      role="status"
      className="space-y-3 rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-3 text-xs"
    >
      <p className="font-semibold text-[var(--color-success-text)]">
        Save these 8 recovery codes somewhere safe. They are shown only now, and each one works once.
      </p>
      <ul className="grid grid-cols-1 gap-1.5 font-mono @md:grid-cols-2">
        {codes.map((code) => (
          <li
            key={code}
            className="rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 py-1 text-[var(--color-text-primary)] select-all"
          >
            {code}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="secondary"
          onClick={() => void navigator.clipboard?.writeText(codes.join("\n")).then(() => setCopied(true))}
        >
          {copied ? "Copied" : "Copy codes"}
        </Button>
        <Button type="button" onClick={onDone}>
          I have saved them
        </Button>
      </div>
    </div>
  );
}

/**
 * Sign-in with a code from an authenticator app (TOTP): setting it up, new recovery codes and turning it off, unless the
 * person's organization requires it.
 */
export function TwoStepCard({ required = false }: { required?: boolean }) {
  const { mfa, refreshSession, setCsrfToken, apiFetch } = useSession();
  const [setup, setSetup] = useState<MfaSetup | null>(null);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [confirming, setConfirming] = useState<"codes" | "off" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const on = mfa?.mfaEnabled === true;

  const start = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      setSetup(await startMfaSetup(apiFetch, password));
    } catch (cause) {
      setError(messageOf(cause, "Two-step sign-in could not be started. Try again."));
    } finally {
      setPassword("");
      setBusy(false);
    }
  };

  const confirm = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      const enabled = await verifyMfa(apiFetch, code.trim());
      setCsrfToken(enabled.csrfToken);
      setRecoveryCodes(enabled.recoveryCodes);
      setSetup(null);
      await refreshSession();
    } catch (cause) {
      setError(messageOf(cause, "That code could not be checked. Try again."));
    } finally {
      setCode("");
      setBusy(false);
    }
  };

  return (
    <Card className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <CardTitle>Two-step sign-in</CardTitle>
        <StatusBadge tone={on ? "active" : "warning"} label={on ? "On" : "Off"} />
      </div>

      <p className="text-sm text-[var(--color-text-secondary)]">
        {on ? (
          <>
            Signing in asks for a code from your authenticator app. Recovery codes left:{" "}
            <strong className="tabular-nums">{mfa.remainingRecoveryCodes}</strong>
            {required ? ". Your organization requires it, so it cannot be turned off." : null}
          </>
        ) : (
          "Ask for a code from an authenticator app on your phone as well as your password. Recommended for everyone who manages accounts or money."
        )}
      </p>

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]"
        >
          {error}
        </p>
      ) : null}

      {recoveryCodes ? <RecoveryCodes codes={recoveryCodes} onDone={() => setRecoveryCodes(null)} /> : null}

      {!on && !setup && !recoveryCodes ? (
        <form onSubmit={(e) => void start(e)} className="space-y-3">
          <div>
            <label htmlFor="mfa-setup-password" className="mb-1 block text-xs font-medium">
              Your current password
              <RequiredMark />
            </label>
            <input
              id="mfa-setup-password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="field w-full"
            />
          </div>
          <Button type="submit" loading={busy}>
            Set up two-step sign-in
          </Button>
        </form>
      ) : null}

      {!on && setup ? (
        <form onSubmit={(e) => void confirm(e)} className="space-y-4 border-t border-[var(--color-border)] pt-4">
          <div className="flex flex-wrap items-start gap-4">
            <QrImage text={setup.otpauthUri} label="QR code for your authenticator app" side={176} />
            <div className="min-w-0 flex-1 basis-48 space-y-2 text-sm">
              <p>
                Scan this with an authenticator app, such as Google Authenticator, Microsoft Authenticator or 1Password.
              </p>
              <p className="text-xs text-[var(--color-text-secondary)]">On this phone, or cannot scan it?</p>
              <p className="text-xs">
                <a href={setup.otpauthUri} className="font-medium underline">
                  Open it in your authenticator app
                </a>{" "}
                or type this key:
              </p>
              <p className="font-mono text-xs break-all select-all">{setup.secretBase32}</p>
            </div>
          </div>
          <div>
            <label htmlFor="mfa-verify-code" className="mb-1 block text-xs font-medium">
              6-digit code from the app
              <RequiredMark />
            </label>
            <input
              id="mfa-verify-code"
              required
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="123456"
              className="field w-full"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={busy}>
              Turn on
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => {
                setSetup(null);
                setCode("");
                setError(null);
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : null}

      {on && !recoveryCodes ? (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" onClick={() => setConfirming("codes")}>
            Get new recovery codes
          </Button>
          {required ? null : (
            <Button type="button" variant="secondary" onClick={() => setConfirming("off")}>
              Turn off
            </Button>
          )}
        </div>
      ) : null}

      {confirming === "codes" ? (
        <ConfirmedForm
          idPrefix="mfa-codes"
          title="Get new recovery codes"
          description="Your earlier recovery codes stop working. Confirm with your password and a code from your app, or a recovery code."
          submitLabel="Get new codes"
          onClose={() => setConfirming(null)}
          onSubmit={async (stepUp) => {
            const codes = await replaceRecoveryCodes(apiFetch, stepUp);
            setRecoveryCodes(codes);
            setConfirming(null);
            await refreshSession();
          }}
        />
      ) : null}
      {confirming === "off" ? (
        <ConfirmedForm
          idPrefix="mfa-off"
          title="Turn off two-step sign-in"
          description="Your password alone will sign you in, and your other devices are signed out. Confirm with your password and a code from your app, or a recovery code."
          submitLabel="Turn off"
          danger
          onClose={() => setConfirming(null)}
          onSubmit={async (stepUp) => {
            const disabled = await disableMfa(apiFetch, stepUp);
            setCsrfToken(disabled.csrfToken);
            setConfirming(null);
            await refreshSession();
          }}
        />
      ) : null}
    </Card>
  );
}
