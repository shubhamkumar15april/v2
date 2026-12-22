"use client";

import React from "react";

/** Body fields the API reads for Owner step-up (identity/mfa.ts `verifyOwnerStepUp`). */
export interface OwnerStepUpInput {
  currentPassword: string;
  totpCode?: string;
}

/** Builds the step-up body fragment: the password, plus the authenticator code only when one was typed. */
export function ownerStepUp(password: string, totp: string): OwnerStepUpInput {
  const code = totp.trim();
  return { currentPassword: password, ...(code ? { totpCode: code } : {}) };
}

/** Owner password + authenticator code inputs for sensitive actions (refunds, payment connector changes). */
export function OwnerStepUpFields({
  idPrefix,
  password,
  totp,
  onPasswordChange,
  onTotpChange,
  disabled,
}: {
  idPrefix: string;
  password: string;
  totp: string;
  onPasswordChange: (value: string) => void;
  onTotpChange: (value: string) => void;
  disabled?: boolean;
}) {
  const field =
    "min-h-10 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 text-sm text-[var(--color-text-primary)]";
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <div>
        <label htmlFor={`${idPrefix}-owner-password`} className="mb-1 block text-xs font-medium">
          Owner current password
        </label>
        <input
          id={`${idPrefix}-owner-password`}
          type="password"
          autoComplete="current-password"
          disabled={disabled}
          value={password}
          onChange={(e) => onPasswordChange(e.target.value)}
          className={field}
        />
      </div>
      <div>
        <label htmlFor={`${idPrefix}-owner-totp`} className="mb-1 block text-xs font-medium">
          Authenticator code (if MFA is on)
        </label>
        <input
          id={`${idPrefix}-owner-totp`}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={12}
          disabled={disabled}
          value={totp}
          onChange={(e) => onTotpChange(e.target.value)}
          className={`${field} font-mono`}
        />
      </div>
    </div>
  );
}
