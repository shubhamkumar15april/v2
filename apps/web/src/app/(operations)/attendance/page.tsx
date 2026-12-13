"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Fingerprint, Search } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { MemberStatusBadge } from "@/components/members/member-status-badge";
import { useDemoStore } from "@/demo/demo-store";
import type { DerivedMemberStatus } from "@/demo/types";
import { formatMoneyMinor } from "@/lib/format";
import { isDemoMode } from "@/lib/data/mode";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { ViewCustomizer } from "@/components/layout/section-customizer";
import { useCustomization } from "@/lib/customization/preferences";
import { cn } from "@/lib/utils";

interface ServerLookupMember {
  id: string;
  memberCode: string;
  displayName: string;
  accessStatus: DerivedMemberStatus;
}

interface ServerMemberBalance {
  id: string;
  firstName: string;
  lastName: string;
  memberCode: string;
  accessStatus: DerivedMemberStatus;
  outstandingMinor: number;
  currency: string;
}

interface ServerAttendanceRow {
  id: string;
  memberId: string;
  memberName?: string | null;
  memberCode?: string | null;
  checkedInAt: string;
  gymDay: string;
  source: string;
  overrideReason: string | null;
}

function ServerAttendanceView() {
  const { user, authenticated, apiFetch } = useSession();
  const { getSectionView } = useCustomization();
  const attView = getSectionView("attendance");
  const [query, setQuery] = useState("");
  const [candidates, setCandidates] = useState<ServerLookupMember[]>([]);
  const [selected, setSelected] = useState<ServerMemberBalance | null>(null);
  const [overrideReason, setOverrideReason] = useState("");
  const [manualSourceFilter, setManualSourceFilter] = useState<"all" | "desk" | "manual_override" | "biometric" | null>(null);
  const sourceFilter: "all" | "desk" | "manual_override" | "biometric" =
    manualSourceFilter ??
    (attView.defaultFilter === "desk" || attView.defaultFilter === "manual_override" || attView.defaultFilter === "biometric"
      ? attView.defaultFilter
      : "all");
  const [biometricStatus, setBiometricStatus] = useState<{ enabled: boolean; devices: number } | null>(null);
  const [attendanceLog, setAttendanceLog] = useState<ServerAttendanceRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [logSearch, setLogSearch] = useState("");
  const [debouncedLogSearch, setDebouncedLogSearch] = useState("");
  const [gymDay, setGymDay] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedLogSearch(logSearch.trim()), 250);
    return () => clearTimeout(timer);
  }, [logSearch]);

  useEffect(() => {
    const canManageBio = user?.role === "owner" || user?.role === "manager";
    if (!authenticated || !canManageBio) return;
    let active = true;
    void apiFetch<{ connector: { enabled: boolean } | null; devices: Array<{ revokedAt: string | null }> }>(
      "/api/v1/integrations/biometrics",
    )
      .then(({ data }) => {
        if (!active) return;
        setBiometricStatus({
          enabled: Boolean(data.connector?.enabled),
          devices: data.devices.filter((d) => !d.revokedAt).length,
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, user?.role]);

  const loadLog = useCallback(async () => {
    if (!authenticated) return;
    const qs = new URLSearchParams();
    if (sourceFilter !== "all") qs.set("source", sourceFilter);
    if (debouncedLogSearch) qs.set("q", debouncedLogSearch);
    qs.set("limit", String(attView.pageSize));
    try {
      const { data } = await apiFetch<{ items: ServerAttendanceRow[]; nextCursor?: string | null }>(
        `/api/v1/attendance?${qs.toString()}`,
      );
      setAttendanceLog(data.items);
      setNextCursor(data.nextCursor ?? null);
    } catch {
      // ignore
    }
  }, [apiFetch, attView.pageSize, authenticated, debouncedLogSearch, sourceFilter]);

  const loadMoreLog = async () => {
    if (!nextCursor || loadingMore || !authenticated) return;
    setLoadingMore(true);
    try {
      const qs = new URLSearchParams({ limit: String(attView.pageSize), cursor: nextCursor });
      if (sourceFilter !== "all") qs.set("source", sourceFilter);
      if (debouncedLogSearch) qs.set("q", debouncedLogSearch);
      const { data } = await apiFetch<{ items: ServerAttendanceRow[]; nextCursor?: string | null }>(
        `/api/v1/attendance?${qs.toString()}`,
      );
      setAttendanceLog((prev) => [...prev, ...data.items]);
      setNextCursor(data.nextCursor ?? null);
    } catch {
      // ignore
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    void apiFetch<{ gymDay: string }>("/api/v1/overview")
      .then(({ data }) => {
        if (active) setGymDay(data.gymDay);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated]);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    const timer = setTimeout(() => {
      const qs = new URLSearchParams({ limit: "6" });
      if (query.trim()) qs.set("q", query.trim());
      void apiFetch<{ items: ServerLookupMember[] }>(`/api/v1/members?${qs.toString()}`)
        .then(({ data }) => {
          if (active) setCandidates(data.items);
        })
        .catch(() => {});
    }, 200);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [apiFetch, authenticated, query]);

  useEffect(() => {
    let active = true;
    if (!authenticated) return;
    const qs = new URLSearchParams({ limit: String(attView.pageSize) });
    if (sourceFilter !== "all") qs.set("source", sourceFilter);
    if (debouncedLogSearch) qs.set("q", debouncedLogSearch);
    apiFetch<{ items: ServerAttendanceRow[]; nextCursor?: string | null }>(`/api/v1/attendance?${qs.toString()}`)
      .then(({ data }) => {
        if (!active) return;
        setAttendanceLog(data.items);
        setNextCursor(data.nextCursor ?? null);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apiFetch, attView.pageSize, authenticated, debouncedLogSearch, sourceFilter]);

  const selectMember = async (memberId: string) => {
    setFeedback(null);
    try {
      const { data } = await apiFetch<ServerMemberBalance>(`/api/v1/members/${memberId}`);
      setSelected(data);
    } catch (err) {
      setFeedback(err instanceof ApiProblemError ? err.message : "Failed to inspect member.");
    }
  };

  const handleCheckIn = async () => {
    if (!selected) return;
    setFeedback(null);
    try {
      await apiFetch("/api/v1/check-ins", {
        method: "POST",
        body: { memberId: selected.id, source: "desk" },
      });
      setFeedback(`Checked in ${selected.firstName} ${selected.lastName}.`);
      await loadLog();
    } catch (err) {
      setFeedback(err instanceof ApiProblemError ? err.message : "Check-in rejected.");
    }
  };

  const handleOverride = async () => {
    if (!selected) return;
    setFeedback(null);
    try {
      await apiFetch("/api/v1/check-ins/overrides", {
        method: "POST",
        body: { memberId: selected.id, reason: overrideReason.trim() },
      });
      setOverrideReason("");
      setFeedback("Manual override check-in recorded.");
      await loadLog();
    } catch (err) {
      setFeedback(err instanceof ApiProblemError ? err.message : "Override rejected.");
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Attendance"
        subtitle={gymDay ? `Check members in and monitor the front desk in real time · Gym day ${gymDay}` : "Check members in and monitor the front desk in real time."}
        actions={
          <ViewCustomizer
            sectionKey="attendance"
            title="Attendance"
            columns={[
              { id: "source", label: "Check-in source / override" },
              { id: "gymDay", label: "Gym day date" },
            ]}
            filterOptions={[
              { value: "all", label: "All activity" },
              { value: "desk", label: "Desk check-ins only" },
              { value: "manual_override", label: "Manual overrides only" },
            ]}
            onApplyFilter={(f) => setManualSourceFilter(f as "all" | "desk" | "manual_override")}
          />
        }
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]">
                <Fingerprint className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <CardTitle>Member check-in</CardTitle>
                <p className="text-xs text-[var(--color-text-secondary)]">Find a member to verify access.</p>
              </div>
            </div>

            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--color-text-secondary)]"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Lookup member for check-in"
                placeholder="Name, member code, or phone..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="min-h-11 w-full rounded-lg border border-[var(--color-border)] py-2 pr-3 pl-9 text-sm"
              />
            </div>

            {query.trim().length > 0 && candidates.length === 0 ? (
              <p className="rounded-lg border border-dashed border-[var(--color-border)] px-3 py-2 text-xs text-[var(--color-text-secondary)]">
                No members matched &ldquo;{query.trim()}&rdquo;.
              </p>
            ) : (
              <ul className="space-y-1.5">
                {candidates.map((m) => (
                  <li key={m.id}>
                    <button
                      type="button"
                      onClick={() => void selectMember(m.id)}
                      className={cn(
                        "flex min-h-11 w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm transition-colors",
                        selected?.id === m.id
                          ? "border-[var(--color-accent-text)] bg-[var(--color-accent-soft)]"
                          : "border-[var(--color-border)] hover:bg-[var(--color-bg-subtle)]",
                      )}
                    >
                      <span className="min-w-0 truncate">
                        <strong>{m.displayName}</strong>{" "}
                        <span className="text-xs text-[var(--color-text-secondary)]">({m.memberCode})</span>
                      </span>
                      <MemberStatusBadge status={m.accessStatus} />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {selected ? (
              <div className="space-y-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-4 text-sm">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">
                    {selected.firstName} {selected.lastName}
                  </span>
                  <MemberStatusBadge status={selected.accessStatus} />
                </div>

                {selected.outstandingMinor > 0 ? (
                  <p role="alert" className="rounded-lg border border-[var(--color-warning)]/40 bg-[var(--color-warning-bg)] p-2 text-xs font-medium text-[var(--color-warning-text)]">
                    Unpaid balance warning: {formatMoneyMinor(selected.outstandingMinor, selected.currency)} open. Check-in remains allowed if active.
                  </p>
                ) : null}

                {selected.accessStatus === "active" ? (
                  <Button type="button" className="w-full" onClick={() => void handleCheckIn()}>
                    Confirm check-in
                  </Button>
                ) : user?.role === "owner" || user?.role === "manager" ? (
                  <div className="space-y-2">
                    <p className="text-xs text-[var(--color-danger-text)]">
                      No active membership covering today. Owner/Manager may override with reason:
                    </p>
                    <input
                      aria-label="Override reason"
                      placeholder="Required override reason..."
                      value={overrideReason}
                      onChange={(e) => setOverrideReason(e.target.value)}
                      className="min-h-11 w-full rounded-lg border border-[var(--color-border)] px-3 text-sm"
                    />
                    <Button type="button" variant="danger" className="w-full" onClick={() => void handleOverride()}>
                      Record override check-in
                    </Button>
                  </div>
                ) : (
                  <p className="text-xs font-medium text-[var(--color-danger-text)]">
                    Check-in blocked: Reception cannot override check-in without an active membership.
                  </p>
                )}
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--color-border)] py-8 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--color-bg-subtle)] text-[var(--color-accent-text)]">
                  <Fingerprint className="h-6 w-6" aria-hidden="true" />
                </div>
                <p className="mt-3 text-sm font-medium text-[var(--color-text-primary)]">Ready for the next member</p>
                <p className="text-xs text-[var(--color-text-secondary)]">Search or pick a member above to verify access.</p>
              </div>
            )}

            {feedback ? (
              <p role="status" className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-2.5 text-xs">
                {feedback}
              </p>
            ) : null}
          </div>

          <div className="border-t border-[var(--color-border)] pt-3 text-[11px] text-[var(--color-text-secondary)]">
            <p className="flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--color-success)]" aria-hidden="true" />
              <span>
                Manual check-in available
                {biometricStatus?.enabled
                  ? ` · TimeWatch biometric gateway active (${biometricStatus.devices} terminal${biometricStatus.devices === 1 ? "" : "s"})`
                  : user?.role === "owner" || user?.role === "manager"
                    ? " · Biometric device not connected"
                    : ""}
              </span>
            </p>
          </div>
        </Card>

        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Activity log</CardTitle>
              <p className="text-xs text-[var(--color-text-secondary)]">
                {attendanceLog.length} recorded entries · Check-in ledger
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--color-text-secondary)]"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  aria-label="Search attendance log"
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                  placeholder="Filter member or code"
                  className="min-h-11 w-44 rounded-lg border border-[var(--color-border)] py-1.5 pr-2.5 pl-8 text-xs"
                />
              </div>
              <select
                aria-label="Filter attendance source"
                value={sourceFilter}
                onChange={(e) => setManualSourceFilter(e.target.value as "all" | "desk" | "manual_override" | "biometric")}
                className="min-h-11 rounded-lg border border-[var(--color-border)] px-2.5 text-xs"
              >
                <option value="all">All activity</option>
                <option value="desk">Desk</option>
                <option value="biometric">Biometric</option>
                <option value="manual_override">Manual override</option>
              </select>
            </div>
          </div>

          {attendanceLog.length === 0 ? (
            <p className="py-6 text-center text-xs text-[var(--color-text-secondary)]">
              No attendance activity matches this filter yet.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--color-border)] text-sm">
              {attendanceLog.map((att) => {
                const displayLabel = att.memberName
                  ? att.memberCode
                    ? `${att.memberName} (${att.memberCode})`
                    : att.memberName
                  : att.memberId;
                return (
                <li
                  key={att.id}
                  className={cn("flex items-center justify-between gap-2", attView.density === "compact" ? "py-1.5" : "py-2.5")}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className={cn(
                        "h-2 w-2 shrink-0 rounded-full",
                        att.source === "manual_override" ? "bg-[var(--color-warning)]" : "bg-[var(--color-success)]",
                      )}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-[var(--color-text-primary)]">
                        {displayLabel}
                      </p>
                      {!attView.hiddenColumns.includes("source") ? (
                        <p className="truncate text-xs text-[var(--color-text-secondary)]">
                          {att.overrideReason ? `Override: ${att.overrideReason}` : `Checked in · ${att.source}`}
                        </p>
                      ) : null}
                    </div>
                  </div>
                  {!attView.hiddenColumns.includes("gymDay") ? (
                    <span className="tabular-nums shrink-0 text-xs text-[var(--color-text-secondary)]">{att.gymDay}</span>
                  ) : null}
                </li>
                );
              })}
            </ul>
          )}

          {nextCursor ? (
            <div className="flex justify-center border-t border-[var(--color-border)] pt-3">
              <Button type="button" variant="secondary" size="sm" loading={loadingMore} onClick={() => void loadMoreLog()}>
                Load more check-ins
              </Button>
            </div>
          ) : null}
        </Card>
      </div>
    </div>
  );
}

function DemoAttendanceView() {
  const { state, getDerivedMemberStatus, getMemberOutstandingMinor, checkInMember } = useDemoStore();
  const { getSectionView } = useCustomization();
  const attView = getSectionView("attendance");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [overrideReason, setOverrideReason] = useState("");
  const [manualSourceFilter, setManualSourceFilter] = useState<"all" | "desk" | "manual_override" | "biometric" | null>(null);
  const sourceFilter: "all" | "desk" | "manual_override" | "biometric" =
    manualSourceFilter ??
    (attView.defaultFilter === "desk" || attView.defaultFilter === "manual_override" || attView.defaultFilter === "biometric"
      ? attView.defaultFilter
      : "all");
  const [feedback, setFeedback] = useState<string | null>(null);

  const candidates = useMemo(() => {
    const q = query.trim().toLowerCase();
    return state.members
      .filter((m) => m.status !== "anonymized")
      .filter(
        (m) =>
          !q ||
          `${m.firstName} ${m.lastName}`.toLowerCase().includes(q) ||
          m.memberCode.toLowerCase().includes(q) ||
          (m.phone ?? "").toLowerCase().includes(q),
      )
      .slice(0, 6);
  }, [state.members, query]);

  const selectedMember = selectedId ? state.members.find((m) => m.id === selectedId) ?? null : null;
  const selectedStatus = selectedMember ? getDerivedMemberStatus(selectedMember.id) : null;
  const selectedBalance = selectedMember ? getMemberOutstandingMinor(selectedMember.id) : 0;
  const filteredLog = state.attendance.filter((a) => sourceFilter === "all" || a.source === sourceFilter);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Attendance"
        subtitle={`Check members in and monitor the front desk in real time · Gym day ${state.todayGymDay}`}
        actions={
          <ViewCustomizer
            sectionKey="attendance"
            title="Attendance"
            columns={[
              { id: "source", label: "Check-in source / override" },
              { id: "gymDay", label: "Gym day date" },
            ]}
            filterOptions={[
              { value: "all", label: "All activity" },
              { value: "desk", label: "Desk check-ins only" },
              { value: "manual_override", label: "Manual overrides only" },
            ]}
            onApplyFilter={(f) => setManualSourceFilter(f as "all" | "desk" | "manual_override")}
          />
        }
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]">
                <Fingerprint className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <CardTitle>Member check-in</CardTitle>
                <p className="text-xs text-[var(--color-text-secondary)]">Find a member to verify access.</p>
              </div>
            </div>

            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--color-text-secondary)]"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Lookup member for check-in"
                placeholder="Name, member code, or phone..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="min-h-11 w-full rounded-lg border border-[var(--color-border)] py-2 pr-3 pl-9 text-sm"
              />
            </div>

            {query.trim().length > 0 && candidates.length === 0 ? (
              <p className="rounded-lg border border-dashed border-[var(--color-border)] px-3 py-2 text-xs text-[var(--color-text-secondary)]">
                No members matched &ldquo;{query.trim()}&rdquo;.
              </p>
            ) : (
              <ul className="space-y-1.5">
                {candidates.map((m) => {
                  const st = getDerivedMemberStatus(m.id);
                  return (
                    <li key={m.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedId(m.id);
                          setFeedback(null);
                        }}
                        className={cn(
                          "flex min-h-11 w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm transition-colors",
                          selectedId === m.id
                            ? "border-[var(--color-accent-text)] bg-[var(--color-accent-soft)]"
                            : "border-[var(--color-border)] hover:bg-[var(--color-bg-subtle)]",
                        )}
                      >
                        <span className="min-w-0 truncate">
                          <strong>
                            {m.firstName} {m.lastName}
                          </strong>{" "}
                          <span className="text-xs text-[var(--color-text-secondary)]">({m.memberCode})</span>
                        </span>
                        <MemberStatusBadge status={st} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            {selectedMember && selectedStatus ? (
              <div className="space-y-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-4 text-sm">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">
                    {selectedMember.firstName} {selectedMember.lastName}
                  </span>
                  <MemberStatusBadge status={selectedStatus} />
                </div>

                {selectedBalance > 0 ? (
                  <p role="alert" className="rounded-lg border border-[var(--color-warning)]/40 bg-[var(--color-warning-bg)] p-2 text-xs font-medium text-[var(--color-warning-text)]">
                    Unpaid balance warning: {formatMoneyMinor(selectedBalance, state.branch.currency)} open. Check-in remains allowed if active.
                  </p>
                ) : null}

                {selectedStatus === "active" ? (
                  <Button
                    type="button"
                    className="w-full"
                    onClick={() => {
                      const res = checkInMember(selectedMember.id);
                      setFeedback(res.ok ? `Checked in ${selectedMember.firstName} ${selectedMember.lastName}.` : res.error ?? "Check-in rejected.");
                    }}
                  >
                    Confirm check-in
                  </Button>
                ) : state.activeRole === "owner" || state.activeRole === "manager" ? (
                  <div className="space-y-2">
                    <p className="text-xs text-[var(--color-danger-text)]">
                      No active membership covering today. Owner/Manager may override with reason:
                    </p>
                    <input
                      aria-label="Override reason"
                      placeholder="Required override reason..."
                      value={overrideReason}
                      onChange={(e) => setOverrideReason(e.target.value)}
                      className="min-h-11 w-full rounded-lg border border-[var(--color-border)] px-3 text-sm"
                    />
                    <Button
                      type="button"
                      variant="danger"
                      className="w-full"
                      onClick={() => {
                        const res = checkInMember(selectedMember.id, overrideReason);
                        setFeedback(res.ok ? "Manual override check-in recorded." : res.error ?? "Override rejected.");
                        if (res.ok) setOverrideReason("");
                      }}
                    >
                      Record override check-in
                    </Button>
                  </div>
                ) : (
                  <p className="text-xs font-medium text-[var(--color-danger-text)]">
                    Check-in blocked: Reception cannot override check-in without an active membership.
                  </p>
                )}
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--color-border)] py-8 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--color-bg-subtle)] text-[var(--color-accent-text)]">
                  <Fingerprint className="h-6 w-6" aria-hidden="true" />
                </div>
                <p className="mt-3 text-sm font-medium text-[var(--color-text-primary)]">Ready for the next member</p>
                <p className="text-xs text-[var(--color-text-secondary)]">Search above to get started.</p>
              </div>
            )}

            {feedback ? (
              <p role="status" className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-2.5 text-xs">
                {feedback}
              </p>
            ) : null}
          </div>

          <div className="border-t border-[var(--color-border)] pt-3 text-[11px] text-[var(--color-text-secondary)]">
            <p className="flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--color-success)]" aria-hidden="true" />
              <span>Manual check-in available · Biometric device not connected (Demo Mode)</span>
            </p>
          </div>
        </Card>

        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Activity log</CardTitle>
              <p className="text-xs text-[var(--color-text-secondary)]">
                {filteredLog.length} successful entries · Demo terminal
              </p>
            </div>
            <select
              aria-label="Filter attendance source"
              value={sourceFilter}
              onChange={(e) => setManualSourceFilter(e.target.value as "all" | "desk" | "manual_override")}
              className="min-h-11 rounded-lg border border-[var(--color-border)] px-2.5 text-xs"
            >
              <option value="all">All activity</option>
              <option value="desk">Desk</option>
              <option value="manual_override">Manual override</option>
            </select>
          </div>

          {filteredLog.length === 0 ? (
            <p className="py-6 text-center text-xs text-[var(--color-text-secondary)]">
              No attendance activity matches this filter yet.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--color-border)] text-sm">
              {filteredLog.slice(0, attView.pageSize).map((att) => {
                const m = state.members.find((mem) => mem.id === att.memberId);
                return (
                  <li
                    key={att.id}
                    className={cn("flex items-center justify-between gap-2", attView.density === "compact" ? "py-1.5" : "py-2.5")}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={cn(
                          "h-2 w-2 shrink-0 rounded-full",
                          att.source === "manual_override" ? "bg-[var(--color-warning)]" : "bg-[var(--color-success)]",
                        )}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <p className="truncate font-medium text-[var(--color-text-primary)]">
                          {m ? `${m.firstName} ${m.lastName}` : att.memberId}
                        </p>
                        {!attView.hiddenColumns.includes("source") ? (
                          <p className="truncate text-xs text-[var(--color-text-secondary)]">
                            {att.overrideReason ? `Override: ${att.overrideReason}` : `Checked in · ${att.source}`}
                          </p>
                        ) : null}
                      </div>
                    </div>
                    {!attView.hiddenColumns.includes("gymDay") ? (
                      <span className="tabular-nums shrink-0 text-xs text-[var(--color-text-secondary)]">{att.gymDay}</span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

export default function AttendancePage() {
  return isDemoMode() ? <DemoAttendanceView /> : <ServerAttendanceView />;
}
