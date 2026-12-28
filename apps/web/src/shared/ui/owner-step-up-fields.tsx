"use client";

import React from "react";

/** Body fields the API reads for a password re-check (identity/mfa.ts `verifyStepUp`). */
export interface OwnerStepUpInput {
  currentPassword: string;
  totpCode?: string;
  recoveryCode?: string;
}

/** Builds the step-up body fragment: the password, plus the authenticator (6 digits) or recovery code when one was typed. */
export function ownerStepUp(password: string, totp: string): OwnerStepUpInput {
  const code = totp.trim();
  if (!code) return { currentPassword: password };
  return { currentPassword: password, ...(/^\d{6}$/.test(code) ? { totpCode: code } : { recoveryCode: code }) };
}

/** Own password + authenticator code inputs for sensitive actions (refunds, accounts, connector changes). */
export function OwnerStepUpFields({
  idPrefix,
  passwordLabel = "Owner current password",
  password,
  totp,
  onPasswordChange,
  onTotpChange,
  disabled,
}: {
  idPrefix: string;
  passwordLabel?: string;
  password: string;
  totp: string;
  onPasswordChange: (value: string) => void;
  onTotpChange: (value: string) => void;
  disabled?: boolean;
}) {
  const field = "field w-full";
  return (
    <div className="grid items-end gap-2 @xl:grid-cols-2">
      <div>
        <label htmlFor={`${idPrefix}-owner-password`} className="mb-1 block text-xs font-medium">
          {passwordLabel}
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
          Authenticator or recovery code (if MFA is on)
        </label>
        <input
          id={`${idPrefix}-owner-totp`}
          autoComplete="one-time-code"
          maxLength={24}
          disabled={disabled}
          value={totp}
          onChange={(e) => onTotpChange(e.target.value)}
          className={field}
        />
      </div>
    </div>
  );
}
