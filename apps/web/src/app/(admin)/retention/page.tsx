"use client";

import React, { useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { MemberCombobox } from "@/components/members/member-combobox";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";

interface RetentionCandidate {
  memberId: string;
  memberCode: string;
  displayName: string;
  lastMembershipEndDate: string | null;
  assessmentCount: number;
  hasLegalHold: boolean;
}

export default function RetentionPage() {
  const demo = isDemoMode();
  const { authenticated, apiFetch } = useSession();
  const [items, setItems] = useState<RetentionCandidate[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [stepUpPassword, setStepUpPassword] = useState("");
  const [stepUpTotp, setStepUpTotp] = useState("");

  const [holdMemberId, setHoldMemberId] = useState("");
  const [holdReason, setHoldReason] = useState("");
  const [holdingSubmit, setHoldingSubmit] = useState(false);
  const [exportMemberId, setExportMemberId] = useState("");
  const [exportingSubmit, setExportingSubmit] = useState(false);
  const [exportToken, setExportToken] = useState<string | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (demo || !authenticated) return;
    try {
      const { data } = await apiFetch<{ items: RetentionCandidate[] }>("/api/v1/retention/due");
      setItems(data.items);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Retention review requires Owner role.");
    }
  }, [apiFetch, authenticated, demo]);

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    void apiFetch<{ items: RetentionCandidate[] }>("/api/v1/retention/due")
      .then(({ data }) => {
        if (active) setItems(data.items);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Retention review requires Owner role.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, demo]);

  const toggleSelect = (memberId: string) => {
    setSelectedIds((prev) => (prev.includes(memberId) ? prev.filter((x) => x !== memberId) : [...prev, memberId]));
  };

  const handleConfirmDelete = async () => {
    if (selectedIds.length === 0) return;
    if (!stepUpPassword.trim()) {
      setDialogError("Enter your current Owner password to authorize retention erasure.");
      return;
    }
    setDialogError(null);
    setError(null);
    setFeedback(null);
    const trimmedCode = stepUpTotp.trim();
    const isTotp = /^\d{6}$/.test(trimmedCode);
    try {
      const { data } = await apiFetch<{ wipedAssessmentCount: number }>("/api/v1/retention/confirm-delete", {
        method: "POST",
        body: {
          memberIds: selectedIds,
          currentPassword: stepUpPassword,
          ...(trimmedCode ? (isTotp ? { totpCode: trimmedCode } : { recoveryCode: trimmedCode }) : {}),
        },
      });
      setConfirmOpen(false);
      setStepUpPassword("");
      setStepUpTotp("");
      setSelectedIds([]);
      setFeedback(`Retention deletion complete: ${data.wipedAssessmentCount} assessment(s) wiped and tombstoned.`);
      await load();
    } catch (err) {
      setDialogError(err instanceof ApiProblemError ? err.message : "Failed to wipe assessments.");
    }
  };

  const handleCreateHold = async (e: React.FormEvent) => {
    e.preventDefault();
    if (holdingSubmit) return;
    setError(null);
    setFeedback(null);
    if (!holdMemberId.trim()) {
      setError("Select a member from the search list first.");
      return;
    }
    setHoldingSubmit(true);
    try {
      await apiFetch("/api/v1/retention/legal-holds", {
        method: "POST",
        body: { memberId: holdMemberId.trim(), reason: holdReason.trim() },
      });
      setHoldMemberId("");
      setHoldReason("");
      setFeedback("Legal hold activated.");
      await load();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to create legal hold.");
    } finally {
      setHoldingSubmit(false);
    }
  };

  const handlePreparePrivacyExport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (exportingSubmit) return;
    setError(null);
    setExportToken(null);
    if (!exportMemberId.trim()) {
      setError("Select a member from the search list first.");
      return;
    }
    setExportingSubmit(true);
    try {
      const { data } = await apiFetch<{ token: string; expiresAt: string }>(
        `/api/v1/members/${exportMemberId.trim()}/privacy-export`,
        { method: "POST", body: {} },
      );
      setExportToken(data.token);
      setFeedback(`Privacy export prepared (expires ${data.expiresAt}).`);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to prepare privacy export.");
    } finally {
      setExportingSubmit(false);
    }
  };

  if (demo) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Health Retention & Privacy"
          subtitle="3-year post-membership health record retention review and legal holds"
        />
        <Card>
          <CardTitle>Health Data Retention (Demo)</CardTitle>
          <p className="mt-2 text-sm text-[var(--color-text-secondary)]">Owner retention review and tombstones run in server mode.</p>
        </Card>
      </div>
    );
  }

  const eligibleSelected = items.filter((i) => selectedIds.includes(i.memberId) && !i.hasLegalHold);
  const totalSelectedAssessments = eligibleSelected.reduce((sum, i) => sum + i.assessmentCount, 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Health Retention & Privacy"
        subtitle="3-year post-membership health record retention review and legal holds"
      />

      {error ? (
        <p role="alert" className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]">
          {error}
        </p>
      ) : null}
      {feedback ? (
        <p role="status" className="rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-3 text-sm text-[var(--color-success-text)]">
          {feedback}
        </p>
      ) : null}

      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle>Due for Retention Erasure</CardTitle>
            <p className="text-xs text-[var(--color-text-secondary)]">
              Financial and attendance ledgers are legally retained and never listed here.
            </p>
          </div>
          <Button type="button" variant="danger" disabled={eligibleSelected.length === 0} onClick={() => setConfirmOpen(true)}>
            Confirm erase ({eligibleSelected.length} members)
          </Button>
        </div>

        {items.length === 0 ? (
          <p className="text-sm text-[var(--color-text-secondary)]">No members currently due for 3-year health retention erasure.</p>
        ) : (
          <div tabIndex={0} role="region" aria-label="Retention erasure table" className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--color-border)] text-xs text-[var(--color-text-secondary)]">
                  <th className="py-2 pr-3">Select</th>
                  <th className="py-2 pr-3">Member</th>
                  <th className="py-2 pr-3">Last Membership End</th>
                  <th className="py-2 pr-3">Assessments</th>
                  <th className="py-2">Hold Status</th>
                </tr>
              </thead>
              <tbody>
                {items.map((c) => (
                  <tr key={c.memberId} className="border-b border-[var(--color-border)]">
                    <td className="py-2.5 pr-3">
                      <input
                        type="checkbox"
                        aria-label={`Select ${c.displayName}`}
                        disabled={c.hasLegalHold}
                        checked={selectedIds.includes(c.memberId)}
                        onChange={() => toggleSelect(c.memberId)}
                        className="h-4 w-4"
                      />
                    </td>
                    <td className="py-2.5 pr-3 font-medium">
                      {c.displayName} ({c.memberCode})
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-xs">{c.lastMembershipEndDate ?? "—"}</td>
                    <td className="tabular-nums py-2.5 pr-3">{c.assessmentCount}</td>
                    <td className="py-2.5">
                      <StatusBadge tone={c.hasLegalHold ? "danger" : "warning"} label={c.hasLegalHold ? "Legal Hold" : "Due"} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardTitle className="mb-3">Place Legal Hold</CardTitle>
          <form onSubmit={handleCreateHold} className="space-y-3">
            <MemberCombobox
              id="lh-mem"
              label="Member (required)"
              required
              value={holdMemberId}
              onChange={(nextId) => setHoldMemberId(nextId)}
              placeholder="Search member by name, code, or phone…"
            />
            <div>
              <label htmlFor="lh-reason" className="mb-1 block text-xs font-medium">
                Reason (required)
              </label>
              <input
                id="lh-reason"
                required
                value={holdReason}
                onChange={(e) => setHoldReason(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
              />
            </div>
            <Button type="submit" variant="secondary">
              Create legal hold
            </Button>
          </form>
        </Card>

        <Card>
          <CardTitle className="mb-3">Short-Lived Privacy Export (1h TTL)</CardTitle>
          <form onSubmit={handlePreparePrivacyExport} className="space-y-3">
            <MemberCombobox
              id="px-mem"
              label="Member (required)"
              required
              value={exportMemberId}
              onChange={(nextId) => setExportMemberId(nextId)}
              placeholder="Search member by name, code, or phone…"
            />
            <Button type="submit" variant="secondary">
              Prepare export link
            </Button>
          </form>
          {exportToken ? (
            <div className="mt-3 rounded border border-[var(--color-border)] p-3 text-xs">
              <a href={`/api/v1/privacy-exports/${exportToken}`} download className="font-semibold text-[var(--color-accent-text)] underline">
                Download temporary privacy CSV
              </a>
            </div>
          ) : null}
        </Card>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={(nextOpen) => {
          setConfirmOpen(nextOpen);
          if (!nextOpen) {
            setStepUpPassword("");
            setStepUpTotp("");
            setDialogError(null);
          }
        }}
        title="Confirm health assessment retention deletion"
        description="This permanently wipes assessment measures and notes and records replay-safe privacy tombstones."
        consequence={`Exact scope: ${eligibleSelected.length} member(s), ${totalSelectedAssessments} assessment record(s).`}
        confirmLabel={`Erase ${totalSelectedAssessments} assessment(s)`}
        onConfirm={() => void handleConfirmDelete()}
      >
        <div className="space-y-2.5">
          {dialogError ? (
            <p role="alert" className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-2.5 text-xs text-[var(--color-danger-text)]">
              {dialogError}
            </p>
          ) : null}
          <div>
            <label htmlFor="ret-stepup-pw" className="mb-1 block text-xs font-medium text-[var(--color-text-primary)]">
              Owner password (required)
            </label>
            <input
              id="ret-stepup-pw"
              type="password"
              autoComplete="current-password"
              placeholder="Confirm your current password"
              value={stepUpPassword}
              onChange={(e) => setStepUpPassword(e.target.value)}
              className="min-h-10 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3 text-sm"
            />
          </div>
          <div>
            <label htmlFor="ret-stepup-totp" className="mb-1 block text-xs font-medium text-[var(--color-text-secondary)]">
              Authenticator code (required if MFA is enabled)
            </label>
            <input
              id="ret-stepup-totp"
              maxLength={24}
              placeholder="6-digit TOTP or XXXXX-XXXXX-... recovery code"
              value={stepUpTotp}
              onChange={(e) => setStepUpTotp(e.target.value)}
              className="min-h-10 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3 font-mono text-sm"
            />
          </div>
        </div>
      </ConfirmDialog>
    </div>
  );
}
