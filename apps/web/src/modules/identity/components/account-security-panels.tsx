"use client";

import { useCan } from "@/shared/auth/access";
import React, { useState } from "react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { isDemoMode } from "@/shared/config/mode";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { changePassword } from "../api/auth";
import { TwoStepCard } from "./two-step-card";
import { RequiredMark } from "@/shared/ui/required-mark";
import { formatStatus } from "@/shared/lib/format";

/** Password and two-step sign-in. `signOut`: also who is signed in, for a page that does not show it elsewhere. */
export function AccountSecurityPanels({
  signOut = true,
  twoStepRequired = false,
}: {
  signOut?: boolean;
  twoStepRequired?: boolean;
}) {
  const demo = isDemoMode();
  const { user, refreshSession, setCsrfToken, apiFetch, logout } = useSession();
  const can = useCan();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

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

  if (demo) {
    return (
      <Card className="space-y-4">
        <div className="flex items-center justify-between">
          <CardTitle>Account &amp; security</CardTitle>
          <StatusBadge tone="neutral" label="Demo mode" />
        </div>
        <p className="text-xs text-[var(--color-text-secondary)]">
          The demo has no real accounts. In your own Forge you change your password here and turn on two-step sign-in
          with an authenticator app.
        </p>
      </Card>
    );
  }

  return (
    <div className="grid gap-6 @3xl:grid-cols-2">
      <div className="space-y-5">
        {signOut ? (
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
        ) : null}

        {can("account.mfa") ? <TwoStepCard required={twoStepRequired} /> : null}
      </div>

      <Card className="self-start">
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
