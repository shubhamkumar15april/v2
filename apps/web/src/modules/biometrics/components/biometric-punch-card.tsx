"use client";

import React, { useState } from "react";
import { CheckCircle2, DownloadCloud, XCircle } from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { LoadMore, ReadSection } from "@/shared/ui/read-section";
import { StatusBadge } from "@/shared/ui/status-badge";
import { useApiPages } from "@/shared/api/use-api-read";
import type { ScreenRead } from "@/shared/api/use-screen-read";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { formatStatus } from "@/shared/lib/format";
import { useBranchToday } from "@/shared/lib/use-branch-time-zone";
import { MemberCombobox } from "@/modules/members";
import {
  ingestBiometricPunches,
  listBiometricPunches,
  resolveBiometricPunch,
  type BiometricDevice,
  type BiometricPunch,
  type PunchesWorkspace,
  type PunchStatusFilter,
} from "../api/biometrics";
import { SegmentedControl } from "@/shared/ui/segmented-control";
import { EmptyState } from "@/shared/ui/empty-state";

export const PUNCH_STEP = 25;

/** Punches fetched from the terminals and the review queue. */
export function BiometricPunchCard({
  devices,
  canFetch,
  canAssign,
  setError,
  setFeedback,
  firstPage,
}: {
  devices: BiometricDevice[];
  /** The gateway is on and this person may fetch from it (Owner and Manager). */
  canFetch: boolean;
  /** May link an unknown device user to a member (Owner and Manager). */
  canAssign: boolean;
  setError: (message: string | null) => void;
  setFeedback: (message: string | null) => void;
  /** The page's opening request, which holds the first page of punches that need review. */
  firstPage: ScreenRead<PunchesWorkspace>;
}) {
  const { apiFetch } = useSession();
  const branchToday = useBranchToday();
  const [punchFromDate, setPunchFromDate] = useState(branchToday);
  const [punchToDate, setPunchToDate] = useState(branchToday);
  const [punchSerial, setPunchSerial] = useState("");
  const [ingestingPunches, setIngestingPunches] = useState(false);
  const [punchFilter, setPunchFilter] = useState<PunchStatusFilter>("needs_review");
  const [resolvingPunchId, setResolvingPunchId] = useState<string | null>(null);
  const [assignMemberByPunch, setAssignMemberByPunch] = useState<Record<string, string>>({});
  const [overrideReasonByPunch, setOverrideReasonByPunch] = useState<Record<string, string>>({});
  const punches = useApiPages(
    `biometrics/punches/${punchFilter}`,
    firstPage.pages(
      "punches",
      (api, cursor) => listBiometricPunches(api, { status: punchFilter, limit: PUNCH_STEP, cursor }),
      { main: true },
    ),
    "Could not load the attendance punches.",
  );

  const handleIngestPunches = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    setIngestingPunches(true);
    try {
      const data = await ingestBiometricPunches(apiFetch, {
        fromDate: punchFromDate,
        toDate: punchToDate,
        ...(punchSerial ? { serial: punchSerial } : {}),
      });
      setFeedback(
        `Fetched ${data.fetched} punch(es): ${data.admitted} admitted to Attendance, ${data.needsReview} queued for review, ${data.replayedSkipped} replay(s) skipped.`,
      );
      void punches.reload();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to ingest biometric punches.");
    } finally {
      setIngestingPunches(false);
    }
  };

  const handleResolvePunch = async (
    punch: BiometricPunch,
    action: "assign_and_admit" | "admit_override" | "dismiss",
  ) => {
    setError(null);
    setFeedback(null);
    setResolvingPunchId(punch.id);
    try {
      // Only a newly chosen member is sent: sending one means "link this device user", which Reception may not do.
      const memberId = assignMemberByPunch[punch.id] || undefined;
      const reason = overrideReasonByPunch[punch.id]?.trim();
      await resolveBiometricPunch(apiFetch, punch.id, {
        action,
        ...(memberId ? { memberId } : {}),
        ...(reason ? { reason } : {}),
      });
      void punches.reload();
      setFeedback(
        action === "dismiss"
          ? `Dismissed biometric punch from ${punch.externalUserId}.`
          : `Recorded biometric attendance entry for ${punch.memberName ?? punch.externalUserId}.`,
      );
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Could not resolve biometric punch.");
    } finally {
      setResolvingPunchId(null);
    }
  };

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <CardTitle>Punches</CardTitle>
          <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
            Punches are fetched by themselves every five minutes and count as check-ins. Unknown people, wrong device
            clocks and members without a plan wait here for a decision.
          </p>
        </div>
        <SegmentedControl
          label="Punches shown"
          value={punchFilter}
          options={[
            { value: "needs_review", label: "Needs review" },
            { value: "admitted", label: "Admitted" },
            { value: "all", label: "All" },
          ]}
          onChange={setPunchFilter}
        />
      </div>

      {canFetch ? (
        <form
          onSubmit={handleIngestPunches}
          className="grid gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/60 p-4 @xl:grid-cols-4"
        >
          <div>
            <label htmlFor="bio-punch-from" className="mb-1 block text-xs font-medium">
              From Date
            </label>
            <input
              id="bio-punch-from"
              type="date"
              required
              value={punchFromDate}
              onChange={(e) => setPunchFromDate(e.target.value)}
              className="field field-sm w-full"
            />
          </div>
          <div>
            <label htmlFor="bio-punch-to" className="mb-1 block text-xs font-medium">
              To Date
            </label>
            <input
              id="bio-punch-to"
              type="date"
              required
              value={punchToDate}
              onChange={(e) => setPunchToDate(e.target.value)}
              className="field field-sm w-full"
            />
          </div>
          <div>
            <label htmlFor="bio-punch-serial" className="mb-1 block text-xs font-medium">
              Device (optional)
            </label>
            <select
              id="bio-punch-serial"
              value={punchSerial}
              onChange={(e) => setPunchSerial(e.target.value)}
              className="field field-sm w-full"
            >
              <option value="">All branch devices</option>
              {devices.map((d) => (
                <option key={d.id} value={d.serialNumber}>
                  {d.deviceName}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-end">
            <Button type="submit" size="sm" loading={ingestingPunches}>
              <DownloadCloud className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Fetch punches</span>
            </Button>
          </div>
        </form>
      ) : (
        <p className="text-xs text-[var(--color-text-secondary)]">
          {canAssign
            ? "Set up and switch on the door gateway in Door devices to fetch punches."
            : "An Owner or Manager can fetch punches at once."}
        </p>
      )}

      <ReadSection read={punches} label="attendance punches" rows={5}>
        {({ items }) =>
          items.length === 0 ? (
            <EmptyState
              icon={CheckCircle2}
              title={punchFilter === "needs_review" ? "Nothing needs a decision" : "No punches here yet"}
            />
          ) : (
            <div className="space-y-2">
              {items.map((p) => {
                const reviewable = !["admitted", "resolved", "dismissed"].includes(p.ingestStatus);
                return (
                  <div
                    key={p.id}
                    className="space-y-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold text-[var(--color-text-primary)]">
                          {p.memberName ? `${p.memberName} (${p.memberCode})` : `Unmapped ID: ${p.externalUserId}`}
                        </span>
                        <span className="ml-2 font-mono text-[var(--color-text-secondary)]">
                          {p.deviceName ?? p.deviceSerial} · {p.punchTimeRaw} {p.verifyMode ? `(${p.verifyMode})` : ""}
                        </span>
                      </div>
                      <StatusBadge
                        tone={
                          p.ingestStatus === "admitted" || p.ingestStatus === "resolved"
                            ? "active"
                            : p.ingestStatus === "dismissed" || p.ingestStatus === "cooldown_duplicate"
                              ? "neutral"
                              : "warning"
                        }
                        label={formatStatus(p.ingestStatus)}
                      />
                    </div>

                    {reviewable ? (
                      <div className="grid gap-2 border-t border-[var(--color-border)] pt-2 @xl:grid-cols-3">
                        {!p.memberId && !canAssign ? (
                          <p className="text-[var(--color-text-secondary)]">
                            Unknown person. Ask an Owner or Manager to link them to a member.
                          </p>
                        ) : !p.memberId ? (
                          <MemberCombobox
                            id={`assign-${p.id}`}
                            label="Assign to Forge member"
                            value={assignMemberByPunch[p.id] ?? ""}
                            onChange={(memberId) => setAssignMemberByPunch((prev) => ({ ...prev, [p.id]: memberId }))}
                          />
                        ) : null}
                        <div>
                          <label htmlFor={`reason-${p.id}`} className="mb-1 block text-[11px] font-medium">
                            Override reason (for clock-skew / inactive)
                          </label>
                          <input
                            id={`reason-${p.id}`}
                            value={overrideReasonByPunch[p.id] ?? ""}
                            onChange={(e) => setOverrideReasonByPunch((prev) => ({ ...prev, [p.id]: e.target.value }))}
                            placeholder="Optional override note…"
                            className="field field-sm w-full"
                          />
                        </div>
                        <div className="flex flex-wrap items-end gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            loading={resolvingPunchId === p.id}
                            disabled={!p.memberId && !assignMemberByPunch[p.id]}
                            onClick={() =>
                              void handleResolvePunch(
                                p,
                                overrideReasonByPunch[p.id]?.trim() ? "admit_override" : "assign_and_admit",
                              )
                            }
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Admit</span>
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            loading={resolvingPunchId === p.id}
                            onClick={() => void handleResolvePunch(p, "dismiss")}
                          >
                            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Dismiss</span>
                          </Button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )
        }
      </ReadSection>
      <LoadMore read={punches} label="Load more punches" />
    </Card>
  );
}
