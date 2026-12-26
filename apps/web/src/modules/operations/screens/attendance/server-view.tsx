"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Fingerprint, Search } from "lucide-react";
import { PageHeader } from "@/shared/layout/page-header";
import { ATTENDANCE_MENU, SecondaryLayout } from "@/shared/navigation";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { getMember, joinHref, listMembers, MemberStatusBadge } from "@/modules/members";
import { getBiometricState } from "@/modules/biometrics";
import type { DerivedMemberStatus } from "@/demo/types";
import { formatMoneyMinor, formatDate, formatStatus } from "@/shared/lib/format";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { useApiPages, useApiRead } from "@/shared/api/use-api-read";
import { useScreenRead } from "@/shared/api/use-screen-read";
import { useBranchToday } from "@/shared/lib/use-branch-time-zone";
import { LoadMore, ReadSection } from "@/shared/ui/read-section";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import { useCustomization } from "@/shared/customization/preferences";
import { cn } from "@/shared/lib/utils";
import {
  attendanceWorkspaceUrl,
  checkInMember,
  listAttendance,
  overrideCheckIn,
  type AttendanceWorkspace,
} from "@/modules/classes";
import { exactLookup } from "../../lib/check-in-lookup";
import { overrideReasonProblem } from "../../lib/override-reason";
import { OccupancyCard } from "./occupancy-card";

interface ServerLookupMember {
  id: string;
  memberCode: string;
  displayName: string;
  phone: string | null;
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

export function ServerAttendanceView() {
  const { user, authenticated, apiFetch } = useSession();
  const { getSectionView } = useCustomization();
  const attView = getSectionView("attendance");
  const [query, setQuery] = useState("");
  const [candidates, setCandidates] = useState<ServerLookupMember[]>([]);
  const [selected, setSelected] = useState<ServerMemberBalance | null>(null);
  const [overrideReason, setOverrideReason] = useState("");
  const [manualSourceFilter, setManualSourceFilter] = useState<"all" | "desk" | "manual_override" | "biometric" | null>(
    null,
  );
  const sourceFilter: "all" | "desk" | "manual_override" | "biometric" =
    manualSourceFilter ??
    (attView.defaultFilter === "desk" ||
    attView.defaultFilter === "manual_override" ||
    attView.defaultFilter === "biometric"
      ? attView.defaultFilter
      : "all");
  const canManageDevices = user?.role === "owner" || user?.role === "manager";
  const [logSearch, setLogSearch] = useState("");
  const [debouncedLogSearch, setDebouncedLogSearch] = useState("");
  const gymDay = useBranchToday();
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedLogSearch(logSearch.trim()), 250);
    return () => clearTimeout(timer);
  }, [logSearch]);

  const logQuery = {
    limit: attView.pageSize,
    source: sourceFilter !== "all" ? sourceFilter : undefined,
    q: debouncedLogSearch || undefined,
  };
  const screen = useScreenRead<AttendanceWorkspace>(attendanceWorkspaceUrl(logQuery), "attendance");
  const biometrics = useApiRead(
    canManageDevices ? "attendance/biometrics" : null,
    screen.feed("biometrics", getBiometricState),
    "Could not load the door devices.",
  ).data;
  const biometricStatus = biometrics
    ? {
        enabled: Boolean(biometrics.connector?.enabled),
        devices: biometrics.devices.filter((d) => !d.revokedAt).length,
      }
    : null;

  const log = useApiPages(
    `attendance/${sourceFilter}/${attView.pageSize}/${debouncedLogSearch}`,
    screen.pages("attendance", (api, cursor) => listAttendance(api, { ...logQuery, cursor }), { main: true }),
    "Could not load today's attendance.",
    { keepPrevious: true },
  );
  const attendanceLog = log.items;

  const selectMember = useCallback(
    async (memberId: string) => {
      setFeedback(null);
      try {
        const data = await getMember(apiFetch, memberId);
        setSelected({
          ...data,
          accessStatus: data.accessStatus as DerivedMemberStatus,
          outstandingMinor: data.outstandingMinor ?? 0,
        });
      } catch (err) {
        setFeedback(err instanceof ApiProblemError ? err.message : "Failed to inspect member.");
      }
    },
    [apiFetch, setFeedback, setSelected],
  );

  // The first six members come with the page; a typed name, code or number asks for its own matches.
  const firstMembers = useRef(screen.feed("members", (api) => listMembers(api, { limit: 6 })));
  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    const q = query.trim();
    const timer = setTimeout(() => {
      void (q ? listMembers(apiFetch, { q, limit: 6 }) : firstMembers.current(apiFetch))
        .then((data) => {
          if (!active) return;
          const found = data.items as ServerLookupMember[];
          setCandidates(found);
          // A scanned or keyed code or phone number names one member: no need to pick them from the list.
          const exact = exactLookup(query, found);
          if (exact) void selectMember(exact.id);
        })
        .catch(() => {});
    }, 200);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [apiFetch, authenticated, query, selectMember]);

  const handleCheckIn = async () => {
    if (!selected) return;
    setFeedback(null);
    try {
      await checkInMember(apiFetch, selected.id, "desk");
      setFeedback(`Checked in ${selected.firstName} ${selected.lastName}.`);
      await log.reload();
    } catch (err) {
      setFeedback(err instanceof ApiProblemError ? err.message : "Check-in rejected.");
    }
  };

  const handleOverride = async () => {
    if (!selected) return;
    setFeedback(null);
    const problem = overrideReasonProblem(overrideReason);
    if (problem) {
      setFeedback(problem);
      return;
    }
    try {
      await overrideCheckIn(apiFetch, selected.id, overrideReason.trim());
      setOverrideReason("");
      setFeedback("Manual override check-in recorded.");
      await log.reload();
    } catch (err) {
      setFeedback(err instanceof ApiProblemError ? err.message : "Override rejected.");
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Attendance"
        subtitle={`Check members in and monitor the front desk in real time · Today, ${formatDate(gymDay)}`}
        actions={
          <ViewCustomizer
            sectionKey="attendance"
            title="Attendance"
            columns={[
              { id: "source", label: "Check-in source / override" },
              { id: "gymDay", label: "Date" },
            ]}
            filterOptions={[
              { value: "all", label: "All activity" },
              { value: "desk", label: "Desk check-ins only" },
              { value: "biometric", label: "Biometric check-ins only" },
              { value: "manual_override", label: "Manual overrides only" },
            ]}
            onApplyFilter={(f) => setManualSourceFilter(f as "all" | "desk" | "manual_override" | "biometric")}
          />
        }
      />

      <SecondaryLayout menu={ATTENDANCE_MENU} basePath="/attendance">
        <section id="occupancy" aria-label="Occupancy" className="scroll-mt-24">
          {log.data || log.loading ? (
            <OccupancyCard occupancy={log.data?.occupancy} onChanged={log.reload} />
          ) : (
            <Card>
              <CardTitle>In the gym now</CardTitle>
              <p className="mt-2 text-sm text-[var(--color-danger-text)]">
                Not available: today&apos;s attendance could not be loaded. Try again from the activity log.
              </p>
            </Card>
          )}
        </section>

        <div className="grid gap-6 @5xl:grid-cols-2">
          <Card id="check-in" className="flex scroll-mt-24 flex-col justify-between space-y-4">
            <div className="space-y-4">
              <div className="flex items-start gap-3">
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
                  className="field w-full pr-3 pl-9"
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
                    <p
                      role="alert"
                      className="rounded-lg border border-[var(--color-warning)]/35 bg-[var(--color-warning-bg)] p-3 text-sm text-[var(--color-warning-text)]"
                    >
                      Unpaid balance warning: {formatMoneyMinor(selected.outstandingMinor, selected.currency)} open.
                      Check-in remains allowed if active.{" "}
                      <Link
                        href={joinHref("payment", { memberId: selected.id })}
                        className="font-semibold underline underline-offset-2"
                      >
                        Collect payment
                      </Link>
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
                        className="field w-full"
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
                  <p className="text-xs text-[var(--color-text-secondary)]">
                    Search or pick a member above to verify access.
                  </p>
                </div>
              )}

              {feedback ? (
                <p
                  role="status"
                  className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-2.5 text-xs"
                >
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
                    : canManageDevices
                      ? " · Biometric device not connected"
                      : ""}
                </span>
              </p>
              {canManageDevices ? (
                <Link
                  href="/attendance/devices"
                  className="inline-flex min-h-9 items-center font-semibold text-[var(--color-accent-text)] hover:underline"
                >
                  {biometricStatus?.enabled ? "Manage biometric devices" : "Connect a biometric device"}
                </Link>
              ) : null}
            </div>
          </Card>

          <Card id="activity-log" className="scroll-mt-24 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle>Activity log</CardTitle>
                <p className="text-xs text-[var(--color-text-secondary)]">
                  {log.data ? `${attendanceLog.length}${log.hasMore ? "+" : ""} recorded entries · ` : ""}Check-in
                  ledger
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
                    className="field field-sm w-44 pr-2.5 pl-8"
                  />
                </div>
                <select
                  aria-label="Filter attendance source"
                  value={sourceFilter}
                  onChange={(e) =>
                    setManualSourceFilter(e.target.value as "all" | "desk" | "manual_override" | "biometric")
                  }
                  className="field field-sm"
                >
                  <option value="all">All activity</option>
                  <option value="desk">Desk</option>
                  <option value="biometric">Biometric</option>
                  <option value="manual_override">Manual override</option>
                </select>
              </div>
            </div>

            <ReadSection read={log} label="attendance" placeholderClassName="min-h-40">
              {() =>
                attendanceLog.length === 0 ? (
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
                          className={cn(
                            "flex items-center justify-between gap-2",
                            attView.density === "compact" ? "py-1.5" : "py-2.5",
                          )}
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span
                              className={cn(
                                "h-2 w-2 shrink-0 rounded-full",
                                att.source === "manual_override"
                                  ? "bg-[var(--color-warning)]"
                                  : "bg-[var(--color-success)]",
                              )}
                              aria-hidden="true"
                            />
                            <div className="min-w-0">
                              <p className="truncate text-sm font-medium text-[var(--color-text-primary)]">
                                {displayLabel}
                              </p>
                              {!attView.hiddenColumns.includes("source") ? (
                                <p className="truncate text-xs text-[var(--color-text-secondary)]">
                                  {att.overrideReason
                                    ? `Override: ${att.overrideReason}`
                                    : `Checked in · ${formatStatus(att.source)}`}
                                </p>
                              ) : null}
                            </div>
                          </div>
                          {!attView.hiddenColumns.includes("gymDay") ? (
                            <span className="tabular-nums shrink-0 text-xs text-[var(--color-text-secondary)]">
                              {formatDate(att.gymDay)}
                            </span>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                )
              }
            </ReadSection>
            <LoadMore read={log} label="Load more check-ins" />
          </Card>
        </div>
      </SecondaryLayout>
    </div>
  );
}
