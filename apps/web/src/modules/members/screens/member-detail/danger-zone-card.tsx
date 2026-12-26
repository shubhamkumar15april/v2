"use client";

// The owner's permanent delete and anonymise, in their own card at the end of the member profile. Closed until
// opened; opening runs the delete pre-checks and falls back to anonymise when a hard delete is not allowed.
import React, { useState } from "react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { ApiProblemError, type ApiFetch } from "@/shared/auth/session-context";
import { anonymizeMember, deleteMember, getMemberDeleteCheck } from "../../api/members";

interface MemberDeleteCheck {
  eligibleForHardDelete: boolean;
  eligibleForAnonymize: boolean;
  hasLegalHold: boolean;
  activeMembershipCount: number;
  membershipCount: number;
  invoiceCount: number;
  paymentCount: number;
  refundCount: number;
  attendanceCount: number;
  biometricMappingCount: number;
  hasLinkedPortalAccount: boolean;
  ownerMfaEnabled: boolean;
  blockers: string[];
  version: number;
}

export function DangerZoneCard({
  apiFetch,
  profile,
  busy,
  run,
  onError,
  onDeleted,
}: {
  apiFetch: ApiFetch;
  profile: { id: string; memberCode: string; version: number };
  busy: boolean;
  /** Runs a write, shows its message and reloads the profile. */
  run: (fn: () => Promise<string>) => Promise<void>;
  onError: (message: string) => void;
  onDeleted: () => void;
}) {
  const [privacyActionMode, setPrivacyActionMode] = useState<"closed" | "delete" | "anonymize">("closed");
  const [deleteCheck, setDeleteCheck] = useState<MemberDeleteCheck | null>(null);
  const [deleteCheckLoading, setDeleteCheckLoading] = useState(false);
  const [privacyConfirmInput, setPrivacyConfirmInput] = useState("");
  const [privacyReason, setPrivacyReason] = useState("");
  const [ownerPassword, setOwnerPassword] = useState("");
  const [ownerTotp, setOwnerTotp] = useState("");

  const toggle = () => {
    const nextMode = privacyActionMode === "closed" ? "delete" : "closed";
    setPrivacyActionMode(nextMode);
    setPrivacyConfirmInput("");
    setOwnerPassword("");
    setOwnerTotp("");
    if (nextMode === "closed") return;
    setDeleteCheckLoading(true);
    void getMemberDeleteCheck(apiFetch, profile.id)
      .then((data) => {
        setDeleteCheck(data);
        if (!data.eligibleForHardDelete) setPrivacyActionMode("anonymize");
      })
      .catch((err) => {
        onError(err instanceof ApiProblemError ? err.message : "Failed to run deletion pre-checks.");
      })
      .finally(() => setDeleteCheckLoading(false));
  };

  return (
    <Card className="space-y-4 border border-[var(--color-danger)]/30">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <CardTitle>Danger zone</CardTitle>
          <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
            Owner only. Permanently delete this member, or remove their personal details and keep the ledger.
          </p>
        </div>
        <Button type="button" variant={privacyActionMode === "closed" ? "secondary" : "ghost"} onClick={toggle}>
          {privacyActionMode === "closed" ? "Delete or anonymise…" : "Close"}
        </Button>
      </div>

      {privacyActionMode !== "closed" ? (
        <div className="space-y-3 rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold text-[var(--color-danger-text)]">
              Owner Verification &amp; Pre-Deletion Validation
            </p>
            {deleteCheck ? (
              <div className="flex gap-1.5">
                {deleteCheck.eligibleForHardDelete ? (
                  <button
                    type="button"
                    onClick={() => {
                      setPrivacyActionMode("delete");
                      setPrivacyConfirmInput("");
                    }}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                      privacyActionMode === "delete"
                        ? "bg-[var(--color-danger)] text-white"
                        : "border border-[var(--color-border)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)]"
                    }`}
                  >
                    Permanent Delete
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => {
                    setPrivacyActionMode("anonymize");
                    setPrivacyConfirmInput("");
                  }}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                    privacyActionMode === "anonymize"
                      ? "bg-[var(--color-danger)] text-white"
                      : "border border-[var(--color-border)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)]"
                  }`}
                >
                  Anonymize PII
                </button>
              </div>
            ) : null}
          </div>

          {deleteCheckLoading ? (
            <p className="text-[var(--color-text-secondary)]">
              Checking ledger, memberships, attendance, and legal holds...
            </p>
          ) : deleteCheck ? (
            <div className="space-y-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-3 text-[var(--color-text-primary)]">
              <div className="grid gap-1.5 @xl:grid-cols-3">
                <span>
                  Legal holds: <strong>{deleteCheck.hasLegalHold ? "ACTIVE" : "None"}</strong>
                </span>
                <span>
                  Memberships: <strong>{deleteCheck.membershipCount}</strong>
                </span>
                <span>
                  Invoices: <strong>{deleteCheck.invoiceCount}</strong>
                </span>
                <span>
                  Payments/Refunds: <strong>{deleteCheck.paymentCount + deleteCheck.refundCount}</strong>
                </span>
                <span>
                  Attendance logs: <strong>{deleteCheck.attendanceCount}</strong>
                </span>
                <span>
                  Biometric links: <strong>{deleteCheck.biometricMappingCount}</strong>
                </span>
              </div>
              {deleteCheck.blockers.length > 0 ? (
                <div className="rounded-md bg-[var(--color-bg-subtle)] p-2 text-[var(--color-text-secondary)]">
                  <p className="font-semibold text-[var(--color-text-primary)]">
                    Permanent deletion is blocked to preserve double-entry ledgers:
                  </p>
                  <ul className="mt-1 list-disc pl-4">
                    {deleteCheck.blockers.map((b) => (
                      <li key={b}>{b}</li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="font-medium text-[var(--color-success-text)]">
                  Pre-checks passed: member has no financial, membership, attendance, or legal-hold blockers and may be
                  permanently deleted.
                </p>
              )}
            </div>
          ) : null}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              const expectedToken =
                privacyActionMode === "delete" ? `DELETE ${profile.memberCode}` : `ANONYMIZE ${profile.memberCode}`;
              if (privacyConfirmInput !== expectedToken) {
                onError(`Confirmation text must match exactly: ${expectedToken}`);
                return;
              }
              if (privacyReason.trim().length < 10) {
                onError("Verification reason must be at least 10 characters.");
                return;
              }
              void run(async () => {
                if (privacyActionMode === "delete") {
                  await deleteMember(apiFetch, profile.id, deleteCheck?.version ?? profile.version, {
                    reason: privacyReason.trim(),
                    confirmationText: privacyConfirmInput,
                    currentPassword: ownerPassword,
                    ...(ownerTotp.trim() ? { totpCode: ownerTotp.trim() } : {}),
                  });
                  setPrivacyActionMode("closed");
                  onDeleted();
                  return `Member ${profile.memberCode} permanently deleted after Owner verification.`;
                }
                await anonymizeMember(apiFetch, profile.id, {
                  reason: privacyReason.trim(),
                  currentPassword: ownerPassword,
                  ...(ownerTotp.trim() ? { totpCode: ownerTotp.trim() } : {}),
                });
                setPrivacyActionMode("closed");
                return "Personal details are removed; payment and attendance history is kept.";
              });
            }}
            className="space-y-2.5"
          >
            <p className="text-[var(--color-danger-text)]">
              {privacyActionMode === "delete"
                ? "Irreversible hard delete: permanently removes this unbilled member profile, portal access, and biometric links, while writing an immutable tombstone."
                : "Irreversible anonymization: scrubs personal details and blocks future check-ins while preserving audited ledger history."}
            </p>
            <input
              aria-label={privacyActionMode === "delete" ? "Deletion reason" : "Anonymize reason"}
              required
              minLength={10}
              placeholder={
                privacyActionMode === "delete"
                  ? "Reason for permanent deletion (min 10 chars)..."
                  : "Approved deletion/anonymization reason (min 10 chars)..."
              }
              value={privacyReason}
              onChange={(e) => setPrivacyReason(e.target.value)}
              className="field field-sm w-full"
            />
            <input
              aria-label={privacyActionMode === "delete" ? "Delete confirmation" : "Anonymize confirmation"}
              required
              placeholder={`Type ${privacyActionMode === "delete" ? "DELETE" : "ANONYMIZE"} ${profile.memberCode}`}
              value={privacyConfirmInput}
              onChange={(e) => setPrivacyConfirmInput(e.target.value)}
              className="field field-sm w-full"
            />
            <div className="grid gap-2 @xl:grid-cols-2">
              <input
                type="password"
                aria-label="Owner current password"
                required
                autoComplete="current-password"
                placeholder="Owner current password"
                value={ownerPassword}
                onChange={(e) => setOwnerPassword(e.target.value)}
                className="field field-sm w-full"
              />
              <input
                aria-label="Owner MFA TOTP code"
                inputMode="numeric"
                maxLength={12}
                required={Boolean(deleteCheck?.ownerMfaEnabled)}
                placeholder={
                  deleteCheck?.ownerMfaEnabled ? "6-digit authenticator code" : "Authenticator code (if MFA enabled)"
                }
                value={ownerTotp}
                onChange={(e) => setOwnerTotp(e.target.value)}
                className="field field-sm w-full"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="submit"
                variant="danger"
                disabled={
                  busy ||
                  (privacyActionMode === "delete" && !deleteCheck?.eligibleForHardDelete) ||
                  (privacyActionMode === "anonymize" && Boolean(deleteCheck?.hasLegalHold))
                }
              >
                {privacyActionMode === "delete" ? "Confirm permanent delete" : "Confirm anonymization"}
              </Button>
              <Button type="button" variant="secondary" onClick={() => setPrivacyActionMode("closed")}>
                Cancel
              </Button>
            </div>
          </form>
        </div>
      ) : null}
    </Card>
  );
}
