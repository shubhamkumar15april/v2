"use client";

import React, { useState } from "react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { isDemoMode } from "@/shared/config/mode";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { changePassword, startMfaSetup, verifyMfa } from "../api/auth";
import { RequiredMark } from "@/shared/ui/required-mark";
import { formatStatus } from "@/shared/lib/format";

export function AccountSecurityPanels() {
  const demo = isDemoMode();
  const { user, mfa: mfaStatus, refreshSession, setCsrfToken, apiFetch, logout } = useSession();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [mfaSecret, setMfaSecret] = useState<{ secretBase32: string; otpauthUri: string } | null>(null);
  const [mfaPassword, setMfaPassword] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [mfaError, setMfaError] = useState<string | null>(null);
  const [mfaBusy, setMfaBusy] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setSubmitting(true);
    try {
      // Owner decision (audit, 2026-12-22): this session stays signed in; every other session ends.
      const result = await changePassword(apiFetch, currentPassword, newPassword);
      if (result.csrfToken) setCsrfToken(result.csrfToken);
      setCurrentPassword("");
      setNewPassword("");
      setSuccess("Password changed. You stay signed in here; your other sessions were signed out.");
      await refreshSession();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to change password.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSetupMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mfaBusy) return;
    setMfaError(null);
    setMfaBusy(true);
    try {
      setMfaSecret(await startMfaSetup(apiFetch, mfaPassword));
    } catch (err) {
      setMfaError(err instanceof ApiProblemError ? err.message : "Failed to start MFA setup.");
    } finally {
      setMfaPassword("");
      setMfaBusy(false);
    }
  };

  const handleVerifyMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mfaBusy) return;
    setMfaError(null);
    setMfaBusy(true);
    try {
      const data = await verifyMfa(apiFetch, totpCode.trim());
      if (data.csrfToken) setCsrfToken(data.csrfToken);
      setRecoveryCodes(data.recoveryCodes);
      setMfaSecret(null);
      setTotpCode("");
      await refreshSession();
    } catch (err) {
      setMfaError(err instanceof ApiProblemError ? err.message : "Invalid TOTP verification code.");
    } finally {
      setMfaBusy(false);
    }
  };

  if (demo) {
    return (
      <Card className="space-y-4">
        <div className="flex items-center justify-between">
          <CardTitle>Account &amp; security</CardTitle>
          <StatusBadge tone="neutral" label="Demo mode" />
        </div>
        <p className="text-xs text-[var(--color-text-secondary)]">
          Passphrase rotation and Owner/Manager Two-Factor Authentication (TOTP MFA) run against PostgreSQL in Server
          Mode.
        </p>
      </Card>
    );
  }

  return (
    <div className="grid gap-6 @3xl:grid-cols-2">
      <div className="space-y-5">
        <Card className="space-y-4">
          <div className="flex items-center justify-between">
            <CardTitle>{user?.displayName ?? "Signed-in account"}</CardTitle>
            {user ? <StatusBadge tone="active" label={formatStatus(user.role)} /> : null}
          </div>
          <Button
            type="button"
            variant="secondary"
            loading={signingOut}
            onClick={async () => {
              setSigningOut(true);
              try {
                await logout();
              } finally {
                setSigningOut(false);
              }
            }}
          >
            Sign out of current session
          </Button>
        </Card>

        {user?.role === "owner" || user?.role === "manager" ? (
          <Card className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <CardTitle>Two-factor authentication (TOTP)</CardTitle>
              <StatusBadge
                tone={mfaStatus?.mfaEnabled ? "active" : "warning"}
                label={mfaStatus?.mfaEnabled ? "Enabled" : "Not configured"}
              />
            </div>

            {mfaStatus?.mfaEnabled ? (
              <p className="text-xs text-[var(--color-text-secondary)]">
                TOTP MFA is active. Unused one-time recovery codes remaining:{" "}
                <strong className="tabular-nums">{mfaStatus.remainingRecoveryCodes}</strong>
              </p>
            ) : (
              <p className="text-xs text-[var(--color-text-secondary)]">
                Required for production Owner accounts (Sec 11.1 / Sec 18.4) and strongly recommended for Managers, who
                can void invoices and manage accounts. Enroll an authenticator app and store the 8 recovery codes
                offline.
              </p>
            )}

            {mfaError ? (
              <p
                role="alert"
                className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]"
              >
                {mfaError}
              </p>
            ) : null}

            {!mfaStatus?.mfaEnabled && !mfaSecret ? (
              <form onSubmit={(e) => void handleSetupMfa(e)} className="space-y-3">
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
                    value={mfaPassword}
                    onChange={(e) => setMfaPassword(e.target.value)}
                    className="field w-full"
                  />
                </div>
                <Button type="submit" loading={mfaBusy}>
                  Set up TOTP MFA
                </Button>
              </form>
            ) : null}

            {mfaSecret ? (
              <form
                onSubmit={(e) => void handleVerifyMfa(e)}
                className="space-y-3 border-t border-[var(--color-border)] pt-3"
              >
                <div className="space-y-1 rounded bg-[var(--color-bg-subtle)] p-3 text-xs">
                  <p className="font-semibold">Manual secret (Base32):</p>
                  <p className="font-mono break-all select-all">{mfaSecret.secretBase32}</p>
                  <p className="pt-1 font-semibold">Authenticator URI:</p>
                  <p className="font-mono break-all select-all">{mfaSecret.otpauthUri}</p>
                </div>
                <div>
                  <label htmlFor="mfa-verify-code" className="mb-1 block text-xs font-medium">
                    Enter 6-digit verification code from your authenticator app
                  </label>
                  <input
                    id="mfa-verify-code"
                    required
                    inputMode="numeric"
                    pattern="[0-9]{6}"
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    placeholder="123456"
                    className="field w-full"
                  />
                </div>
                <Button type="submit">Verify &amp; activate MFA</Button>
              </form>
            ) : null}

            {recoveryCodes ? (
              <div
                role="status"
                className="space-y-2 rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-3 text-xs"
              >
                <p className="font-semibold text-[var(--color-success-text)]">
                  MFA activated. Save these 8 single-use recovery codes offline (shown once):
                </p>
                <ul className="grid grid-cols-2 gap-1.5 font-mono">
                  {recoveryCodes.map((c) => (
                    <li
                      key={c}
                      className="rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 py-1 text-[var(--color-text-primary)]"
                    >
                      {c}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </Card>
        ) : null}
      </div>

      <Card>
        <CardTitle className="mb-3">Change password</CardTitle>
        <form onSubmit={handleChangePassword} className="space-y-4">
          <div>
            <label htmlFor="curr-pwd" className="mb-1 block text-sm font-medium">
              Current password
              <RequiredMark />
            </label>
            <input
              id="curr-pwd"
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="field w-full"
            />
          </div>
          <div>
            <label htmlFor="new-pwd" className="mb-1 block text-sm font-medium">
              New password (min 12 chars, required)
            </label>
            <input
              id="new-pwd"
              type="password"
              required
              minLength={12}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="field w-full"
            />
          </div>

          {error ? (
            <p
              role="alert"
              className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]"
            >
              {error}
            </p>
          ) : null}
          {success ? (
            <p
              role="status"
              className="rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-3 text-sm text-[var(--color-success-text)]"
            >
              {success}
            </p>
          ) : null}

          <Button type="submit" disabled={submitting}>
            {submitting ? "Updating..." : "Update password"}
          </Button>
        </form>
      </Card>
    </div>
  );
}
