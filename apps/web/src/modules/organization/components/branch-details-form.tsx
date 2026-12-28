"use client";

import React, { useState } from "react";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { Button } from "@/shared/ui/button";
import { Notice, fieldClass } from "@/shared/ui/notice";
import { OwnerStepUpFields, ownerStepUp } from "@/shared/ui/owner-step-up-fields";
import { CurrencySelect, TimeZoneSelect } from "@/shared/ui/region-selects";
import { RequiredMark } from "@/shared/ui/required-mark";
import { updateBranch, type ManagedBranch } from "../api/branches";
import {
  BranchInvoiceProfileFields,
  invoiceProfileFrom,
  upiPayeeChanged,
  upiVpaError,
} from "./branch-invoice-profile-fields";

const MONTHS = Array.from({ length: 12 }, (_, index) =>
  new Date(Date.UTC(2000, index, 1)).toLocaleString("en", { month: "long", timeZone: "UTC" }),
);

/** Edits one branch's identity and invoice details, whichever branch the Owner is working in. */
export function BranchDetailsForm({
  branch,
  onSaved,
}: {
  branch: ManagedBranch;
  onSaved: (message: string) => Promise<void>;
}) {
  const { apiFetch } = useSession();
  const [fields, setFields] = useState({
    name: branch.name,
    timeZone: branch.timeZone,
    currency: branch.currency,
    defaultCountryCode: branch.defaultCountryCode,
    financialYearStartMonth: branch.financialYearStartMonth,
  });
  const [profile, setProfile] = useState(() => invoiceProfileFrom(branch));
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirmPayee = upiPayeeChanged(branch, profile);
  const id = `branch-${branch.id}`;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const vpaProblem = upiVpaError(profile.upiVpa);
    if (vpaProblem) return setError(vpaProblem);
    if (confirmPayee && !password) return setError("Enter your current password to change the UPI ID or payee name.");
    setBusy(true);
    setError(null);
    try {
      const saved = await updateBranch(
        apiFetch,
        branch,
        {
          name: fields.name.trim(),
          timeZone: fields.timeZone.trim(),
          currency: fields.currency.trim().toUpperCase(),
          defaultCountryCode: fields.defaultCountryCode.trim(),
          financialYearStartMonth: fields.financialYearStartMonth,
          address: profile.address.trim(),
          upiVpa: profile.upiVpa.trim(),
          upiPayeeName: profile.upiPayeeName.trim(),
        },
        confirmPayee ? ownerStepUp(password, code) : undefined,
      );
      await onSaved(`Saved "${saved.name}".`);
    } catch (cause) {
      setError(cause instanceof ApiProblemError ? cause.message : "Failed to save the branch.");
    } finally {
      setPassword("");
      setCode("");
      setBusy(false);
    }
  };

  const text = (key: "name" | "defaultCountryCode", label: string, maxLength: number) => (
    <div>
      <label htmlFor={`${id}-${key}`} className="mb-1 block text-xs font-medium">
        {label}
        <RequiredMark />
      </label>
      <input
        id={`${id}-${key}`}
        required
        maxLength={maxLength}
        disabled={busy}
        value={fields[key]}
        onChange={(e) => setFields({ ...fields, [key]: e.target.value })}
        className={fieldClass}
      />
    </div>
  );

  return (
    <form onSubmit={(e) => void save(e)} className="space-y-3">
      <div className="grid gap-3 @xl:grid-cols-2 @3xl:grid-cols-3">
        {text("name", "Branch name", 200)}
        <div>
          <label htmlFor={`${id}-timeZone`} className="mb-1 block text-xs font-medium">
            Time zone
          </label>
          <TimeZoneSelect
            id={`${id}-timeZone`}
            disabled={busy}
            value={fields.timeZone}
            onValueChange={(timeZone) => setFields({ ...fields, timeZone })}
            className={fieldClass}
          />
        </div>
        <div>
          <label htmlFor={`${id}-currency`} className="mb-1 block text-xs font-medium">
            Currency
          </label>
          <CurrencySelect
            id={`${id}-currency`}
            disabled={busy}
            value={fields.currency}
            onValueChange={(currency) => setFields({ ...fields, currency })}
            className={fieldClass}
          />
        </div>
        {text("defaultCountryCode", "Country code for phone numbers", 8)}
        <div>
          <label htmlFor={`${id}-fy`} className="mb-1 block text-xs font-medium">
            Financial year starts in
          </label>
          <select
            id={`${id}-fy`}
            disabled={busy}
            value={fields.financialYearStartMonth}
            onChange={(e) => setFields({ ...fields, financialYearStartMonth: Number(e.target.value) })}
            className={fieldClass}
          >
            {MONTHS.map((month, index) => (
              <option key={month} value={index + 1}>
                {month}
              </option>
            ))}
          </select>
        </div>
      </div>
      <BranchInvoiceProfileFields value={profile} onChange={setProfile} disabled={busy} idPrefix={id} />
      {confirmPayee ? (
        <OwnerStepUpFields
          idPrefix={`${id}-payee`}
          passwordLabel="Your current password (needed to change who UPI payments go to)"
          password={password}
          totp={code}
          onPasswordChange={setPassword}
          onTotpChange={setCode}
          disabled={busy}
        />
      ) : null}
      <Notice tone="error">{error}</Notice>
      <Button type="submit" loading={busy}>
        Save branch
      </Button>
    </form>
  );
}
