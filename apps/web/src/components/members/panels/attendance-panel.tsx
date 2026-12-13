"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ClipboardCheck } from "lucide-react";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { MemberCombobox } from "@/components/members/member-combobox";
import { MemberStatusBadge } from "@/components/members/member-status-badge";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/lib/data/mode";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { formatMoneyMinor } from "@/lib/format";

/* -------------------------------------------------------------------------- */
/* 2. TRACK ATTENDANCE                                                        */
/* -------------------------------------------------------------------------- */

interface AttendanceLogItem {
  id: string;
  memberId: string;
  memberName?: string | null;
  memberCode?: string | null;
  checkedInAt: string;
  gymDay: string;
  source: string;
  overrideReason?: string | null;
}

export function MemberAttendancePanel({
  onOpenAccount,
}: {
  onOpenAccount: (memberId: string) => void;
}) {
  const demo = isDemoMode();
  const { user, authenticated, branchId, apiFetch } = useSession();
  const { state: demoState, getDerivedMemberStatus, getMemberOutstandingMinor, checkInMember } = useDemoStore();

  const [selectedId, setSelectedId] = useState("");
  const [serverSelectedProfile, setServerSelectedProfile] = useState<{
    id: string;
    name: string;
    code: string;
    accessStatus: string;
    outstandingMinor: number;
    currency: string;
  } | null>(null);
  const [overrideReason, setOverrideReason] = useState("");
  const [serverRecentLog, setServerRecentLog] = useState<AttendanceLogItem[]>([]);
  const [logTick, setLogTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isManagement = demo || user?.role === "owner" || user?.role === "manager";

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    void apiFetch<{ items: AttendanceLogItem[] }>("/api/v1/attendance?limit=12")
      .then(({ data }) => {
        if (active) setServerRecentLog(data.items);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, branchId, demo, logTick]);

  useEffect(() => {
    if (demo || !authenticated || !selectedId) return;
    let active = true;
    void apiFetch<{
      id: string;
      firstName: string;
      lastName: string;
      memberCode: string;
      accessStatus: string;
      outstandingMinor: number;
      currency: string;
    }>(`/api/v1/members/${encodeURIComponent(selectedId)}`)
      .then(({ data }) => {
        if (!active) return;
        setServerSelectedProfile({
          id: data.id,
          name: `${data.firstName} ${data.lastName}`.trim(),
          code: data.memberCode,
          accessStatus: data.accessStatus,
          outstandingMinor: data.outstandingMinor,
          currency: data.currency,
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, demo, selectedId]);

  const demoRecentLog = useMemo<AttendanceLogItem[]>(() => {
    if (!demo) return [];
    return demoState.attendance.slice(0, 12).map((c) => {
      const m = demoState.members.find((mem) => mem.id === c.memberId);
      return {
        id: c.id,
        memberId: c.memberId,
        memberName: m ? `${m.firstName} ${m.lastName}`.trim() : c.memberId,
        memberCode: m?.memberCode ?? "",
        checkedInAt: c.checkedInAt,
        gymDay: c.gymDay,
        source: c.source,
        overrideReason: c.overrideReason,
      };
    });
  }, [demo, demoState.attendance, demoState.members]);

  const demoSelectedProfile = useMemo(() => {
    if (!demo || !selectedId) return null;
    const m = demoState.members.find((mem) => mem.id === selectedId);
    if (!m) return null;
    return {
      id: m.id,
      name: `${m.firstName} ${m.lastName}`.trim(),
      code: m.memberCode,
      accessStatus: getDerivedMemberStatus(m.id),
      outstandingMinor: getMemberOutstandingMinor(m.id),
      currency: demoState.branch.currency,
    };
  }, [demo, demoState.branch.currency, demoState.members, getDerivedMemberStatus, getMemberOutstandingMinor, selectedId]);

  const recentLog = demo ? demoRecentLog : serverRecentLog;
  const selectedProfile = demo ? demoSelectedProfile : selectedId ? serverSelectedProfile : null;

  const submitCheckIn = async (override: boolean) => {
    if (!selectedProfile) return;
    setError(null);
    setFeedback(null);
    if (override && !overrideReason.trim()) {
      setError("Enter a documented override reason.");
      return;
    }
    if (demo) {
      const res = checkInMember(selectedProfile.id, override ? overrideReason.trim() : undefined);
      if (!res.ok) {
        setError(res.error ?? "Check-in blocked.");
        return;
      }
      setOverrideReason("");
      setFeedback(`Checked in ${selectedProfile.name}.`);
      return;
    }

    setBusy(true);
    try {
      await apiFetch(override ? "/api/v1/check-ins/overrides" : "/api/v1/check-ins", {
        method: "POST",
        body: override
          ? { memberId: selectedProfile.id, reason: overrideReason.trim() }
          : { memberId: selectedProfile.id, source: "desk" },
      });
      setOverrideReason("");
      setFeedback(`Checked in ${selectedProfile.name}.`);
      setLogTick((t) => t + 1);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Check-in failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]">
              <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <CardTitle>Reception Attendance Check-In</CardTitle>
              <p className="text-xs text-[var(--color-text-secondary)]">
                Verify membership gate access, inspect dues, and admit or override members.
              </p>
            </div>
          </div>
          <Button asChild size="sm" variant="secondary">
            <Link href="/attendance">Full attendance desk →</Link>
          </Button>
        </div>

        <MemberCombobox
          id="hub-att-member"
          label="Find member to check in"
          value={selectedId}
          onChange={(id) => {
            setSelectedId(id);
            if (!id) setServerSelectedProfile(null);
            setError(null);
            setFeedback(null);
          }}
        />

        {error ? (
          <p role="alert" className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-2.5 text-xs font-medium text-[var(--color-danger-text)]">
            {error}
          </p>
        ) : null}
        {feedback ? (
          <p role="status" className="rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-2.5 text-xs font-medium text-[var(--color-success-text)]">
            {feedback}
          </p>
        ) : null}

        {selectedProfile ? (
          <div className="space-y-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-semibold text-[var(--color-text-primary)]">
                  {selectedProfile.name}{" "}
                  <span className="font-mono text-xs text-[var(--color-text-secondary)]">
                    ({selectedProfile.code})
                  </span>
                </p>
                <p className="text-xs text-[var(--color-text-secondary)]">
                  Outstanding dues:{" "}
                  <strong className="tabular-nums text-[var(--color-text-primary)]">
                    {formatMoneyMinor(selectedProfile.outstandingMinor, selectedProfile.currency)}
                  </strong>
                </p>
              </div>
              <div className="flex items-center gap-2">
                <MemberStatusBadge status={selectedProfile.accessStatus} />
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => onOpenAccount(selectedProfile.id)}
                >
                  Account
                </Button>
              </div>
            </div>

            {selectedProfile.accessStatus === "active" ? (
              <Button type="button" disabled={busy} onClick={() => void submitCheckIn(false)}>
                {busy ? "Checking in..." : "Confirm desk check-in"}
              </Button>
            ) : isManagement ? (
              <div className="space-y-2 border-t border-[var(--color-border)] pt-3">
                <p className="text-xs font-medium text-[var(--color-warning-text)]">
                  Member status is {selectedProfile.accessStatus}. Manager/Owner override reason required:
                </p>
                <div className="flex flex-wrap gap-2">
                  <input
                    aria-label="Override reason"
                    placeholder="Reason (e.g. trial day, payment promised today)..."
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                    className="min-h-10 min-w-0 flex-1 rounded-md border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3 text-sm"
                  />
                  <Button type="button" variant="secondary" disabled={busy} onClick={() => void submitCheckIn(true)}>
                    Admit with override
                  </Button>
                </div>
              </div>
            ) : (
              <p className="text-xs text-[var(--color-danger-text)]">
                Check-in blocked: member has no active plan. Ask a manager for override or renew first.
              </p>
            )}
          </div>
        ) : null}
      </Card>

      <Card className="space-y-3">
        <CardTitle className="text-base">Recent Branch Check-ins</CardTitle>
        {recentLog.length === 0 ? (
          <p className="text-sm text-[var(--color-text-secondary)]">No check-ins recorded yet.</p>
        ) : (
          <div className="divide-y divide-[var(--color-border)] text-sm">
            {recentLog.map((item) => (
              <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <button
                    type="button"
                    onClick={() => onOpenAccount(item.memberId)}
                    className="font-semibold text-[var(--color-text-primary)] hover:text-[var(--color-accent-text)] hover:underline"
                  >
                    {item.memberName ?? item.memberId}
                  </button>
                  <p className="text-xs text-[var(--color-text-secondary)]">
                    {item.memberCode ? `${item.memberCode} · ` : ""}
                    {item.gymDay} · {item.checkedInAt.slice(11, 16)}
                    {item.overrideReason ? ` · Override: ${item.overrideReason}` : ""}
                  </p>
                </div>
                <StatusBadge
                  tone={item.source === "manual_override" ? "warning" : "active"}
                  label={item.source.replace("_", " ")}
                />
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
