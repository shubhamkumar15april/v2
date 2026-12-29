"use client";

import React, { useState } from "react";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { LoadMore, ReadSection } from "@/shared/ui/read-section";
import { useApiPages } from "@/shared/api/use-api-read";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { MemberCombobox } from "@/modules/members";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { formatDate } from "@/shared/lib/format";
import {
  confirmRetentionDelete,
  createLegalHold,
  listRetentionDue,
  preparePrivacyExport,
  privacyExportUrl,
} from "../api/retention";
import { RequiredMark } from "@/shared/ui/required-mark";
import { DemoData } from "@/shared/auth/demo-data";
import { Notice } from "@/shared/ui/notice";
import { FormSheet } from "@/shared/ui/form-sheet";
import { EmptyState } from "@/shared/ui/empty-state";
import { FileDown, ShieldCheck } from "lucide-react";
import { TableRegion } from "@/shared/ui/table-region";

function RetentionView() {
  const { apiFetch } = useSession();
  const due = useApiPages("retention/due", listRetentionDue, "Retention review requires Owner role.");
  const items = due.items;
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
  const [form, setForm] = useState<"hold" | "export" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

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
      const wipedCount = await confirmRetentionDelete(apiFetch, selectedIds, {
        currentPassword: stepUpPassword,
        ...(trimmedCode ? (isTotp ? { totpCode: trimmedCode } : { recoveryCode: trimmedCode }) : {}),
      });
      setConfirmOpen(false);
      setStepUpPassword("");
      setStepUpTotp("");
      setSelectedIds([]);
      setFeedback(`Retention deletion complete: ${wipedCount} assessment(s) wiped and tombstoned.`);
      await due.reload();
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
      await createLegalHold(apiFetch, holdMemberId.trim(), holdReason.trim());
      setHoldMemberId("");
      setHoldReason("");
      setFeedback("Legal hold activated.");
      await due.reload();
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
      const data = await preparePrivacyExport(apiFetch, exportMemberId.trim());
      setExportToken(data.token);
      setFeedback(`Privacy export prepared (expires ${data.expiresAt}).`);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to prepare privacy export.");
    } finally {
      setExportingSubmit(false);
    }
  };

  const eligibleSelected = items.filter((i) => selectedIds.includes(i.memberId) && !i.hasLegalHold);
  const totalSelectedAssessments = eligibleSelected.reduce((sum, i) => sum + i.assessmentCount, 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Health data & privacy"
        subtitle="Review health records kept 3 years after membership ends, and legal holds"
        actions={
          <>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setError(null);
                setForm("export");
              }}
            >
              <FileDown className="h-4 w-4" aria-hidden="true" />
              Privacy export
            </Button>
            <Button
              type="button"
              onClick={() => {
                setError(null);
                setForm("hold");
              }}
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              Place legal hold
            </Button>
          </>
        }
      />

      <Notice tone="error">{form ? null : error}</Notice>
      <Notice tone="success">{feedback}</Notice>

      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle>Due for retention erasure</CardTitle>
            <p className="text-xs text-[var(--color-text-secondary)]">
              Financial and attendance ledgers are legally retained and never listed here.
            </p>
          </div>
          <Button
            type="button"
            variant="dangerOutline"
            disabled={eligibleSelected.length === 0}
            onClick={() => setConfirmOpen(true)}
          >
            Confirm erase ({eligibleSelected.length} members)
          </Button>
        </div>

        <ReadSection read={due} label="members due for erasure" rows={4}>
          {() =>
            items.length === 0 ? (
              <EmptyState icon={ShieldCheck} title="No members currently due for 3-year health retention erasure." />
            ) : (
              <TableRegion label="Retention erasure table">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th className="w-20">Select</th>
                      <th>Member</th>
                      <th>Membership ended</th>
                      <th>Assessments</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((c) => (
                      <tr key={c.memberId} className="stack-row">
                        <td className="cell-detail">
                          <input
                            type="checkbox"
                            aria-label={`Select ${c.displayName}`}
                            disabled={c.hasLegalHold}
                            checked={selectedIds.includes(c.memberId)}
                            onChange={() => toggleSelect(c.memberId)}
                            className="h-4 w-4"
                          />
                        </td>
                        <td className="cell-lead">
                          <p className="font-medium">{c.displayName}</p>
                          <p className="text-xs text-[var(--color-text-secondary)] tabular-nums">{c.memberCode}</p>
                        </td>
                        <td data-label="Membership ended" className="cell-note tabular-nums">
                          {formatDate(c.lastMembershipEndDate)}
                        </td>
                        <td data-label="Assessments" className="cell-state tabular-nums">
                          {c.assessmentCount}
                        </td>
                        <td className="cell-figure">
                          <StatusBadge
                            tone={c.hasLegalHold ? "danger" : "warning"}
                            label={c.hasLegalHold ? "Legal Hold" : "Due"}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableRegion>
            )
          }
        </ReadSection>
        <LoadMore read={due} label="Load more members" />
      </Card>

      <FormSheet
        open={form === "hold"}
        onOpenChange={(open) => setForm(open ? "hold" : null)}
        title="Place legal hold"
        description="Health records on hold are never erased."
        error={error}
      >
        <form onSubmit={handleCreateHold} className="space-y-3">
          <MemberCombobox
            id="lh-mem"
            label="Member"
            required
            value={holdMemberId}
            onChange={(nextId) => setHoldMemberId(nextId)}
            placeholder="Search member by name, code, or phone…"
          />
          <div>
            <label htmlFor="lh-reason" className="mb-1 block text-xs font-medium">
              Reason
              <RequiredMark />
            </label>
            <input
              id="lh-reason"
              required
              value={holdReason}
              onChange={(e) => setHoldReason(e.target.value)}
              className="field w-full"
            />
          </div>
          <Button type="submit" className="w-full">
            Place legal hold
          </Button>
        </form>
      </FormSheet>
      <FormSheet
        open={form === "export"}
        onOpenChange={(open) => setForm(open ? "export" : null)}
        title="Privacy export"
        description="Makes a download link that works for one hour."
        error={error}
      >
        <form onSubmit={handlePreparePrivacyExport} className="space-y-3">
          <MemberCombobox
            id="px-mem"
            label="Member"
            required
            value={exportMemberId}
            onChange={(nextId) => setExportMemberId(nextId)}
            placeholder="Search member by name, code, or phone…"
          />
          <Button type="submit" className="w-full">
            Prepare export link
          </Button>
        </form>
        {exportToken ? (
          <div className="mt-3 rounded border border-[var(--color-border)] p-3 text-xs">
            <a
              href={privacyExportUrl(exportToken)}
              download
              className="font-semibold text-[var(--color-accent-text)] underline"
            >
              Download temporary privacy CSV
            </a>
          </div>
        ) : null}
      </FormSheet>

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
            <p
              role="alert"
              className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]"
            >
              {dialogError}
            </p>
          ) : null}
          <div>
            <label htmlFor="ret-stepup-pw" className="mb-1 block text-xs font-medium text-[var(--color-text-primary)]">
              Owner password
              <RequiredMark />
            </label>
            <input
              id="ret-stepup-pw"
              type="password"
              autoComplete="current-password"
              placeholder="Confirm your current password"
              value={stepUpPassword}
              onChange={(e) => setStepUpPassword(e.target.value)}
              className="field field-sm w-full"
            />
          </div>
          <div>
            <label
              htmlFor="ret-stepup-totp"
              className="mb-1 block text-xs font-medium text-[var(--color-text-secondary)]"
            >
              Authenticator code (required if MFA is enabled)
            </label>
            <input
              id="ret-stepup-totp"
              maxLength={24}
              placeholder="6-digit TOTP or XXXXX-XXXXX-... recovery code"
              value={stepUpTotp}
              onChange={(e) => setStepUpTotp(e.target.value)}
              className="field field-sm w-full"
            />
          </div>
        </div>
      </ConfirmDialog>
    </div>
  );
}

export default function RetentionScreen() {
  return (
    <DemoData>
      <RetentionView />
    </DemoData>
  );
}
