"use client";

import { useCan } from "@/shared/auth/access";
import React, { useMemo, useState } from "react";
import Link from "next/link";
import { Fingerprint, Search } from "lucide-react";
import { PageHeader } from "@/shared/layout/page-header";
import { ATTENDANCE_MENU, SecondaryLayout } from "@/shared/navigation";
import { Avatar } from "@/shared/ui/avatar";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { joinHref, MemberStatusBadge } from "@/modules/members";
import { useDemoStore } from "@/demo/demo-store";
import { formatMoneyMinor, formatDate, formatStatus, formatWhen } from "@/shared/lib/format";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import { useCustomization } from "@/shared/customization/preferences";
import { cn } from "@/shared/lib/utils";
import { exactLookup } from "../../lib/check-in-lookup";
import { overrideReasonProblem } from "../../lib/override-reason";
import { ListFooter, useShownRows } from "@/shared/ui/list-footer";
import { NoMatches } from "@/shared/ui/empty-state";
import { FilterBar, FilterSelect } from "@/shared/ui/filter-bar";

export function DemoAttendanceView() {
  const { state, getDerivedMemberStatus, getMemberOutstandingMinor, checkInMember } = useDemoStore();
  const can = useCan();
  const { getSectionView } = useCustomization();
  const attView = getSectionView("attendance");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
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

  const selectedMember = selectedId ? (state.members.find((m) => m.id === selectedId) ?? null) : null;
  const selectedStatus = selectedMember ? getDerivedMemberStatus(selectedMember.id) : null;
  const selectedBalance = selectedMember ? getMemberOutstandingMinor(selectedMember.id) : 0;
  const filteredLog = state.attendance.filter((a) => sourceFilter === "all" || a.source === sourceFilter);

  const shownLog = useShownRows(filteredLog, attView.pageSize);
  const clearFilters = () => setManualSourceFilter("all");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Attendance"
        subtitle={`Check members in and monitor the front desk in real time · Today, ${formatDate(state.todayGymDay)}`}
      />

      <SecondaryLayout menu={ATTENDANCE_MENU} basePath="/attendance">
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
                  onChange={(e) => {
                    setQuery(e.target.value);
                    const exact = exactLookup(
                      e.target.value,
                      state.members.filter((m) => m.status !== "anonymized"),
                    );
                    if (exact) {
                      setSelectedId(exact.id);
                      setFeedback(null);
                    }
                  }}
                  className="field w-full pr-3 pl-9"
                />
              </div>

              {query.trim().length > 0 && candidates.length === 0 ? (
                <p className="rounded-lg border border-dashed border-[var(--color-border)] px-3 py-2 text-xs text-[var(--color-text-secondary)]">
                  No members matched &ldquo;{query.trim()}&rdquo;.
                </p>
              ) : (
                <ul className="-mx-2 space-y-0.5">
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
                            "flex min-h-11 w-full items-center gap-3 rounded-xl border px-2 py-1.5 text-left text-sm transition-colors",
                            selectedId === m.id
                              ? "border-[var(--color-accent-text)] bg-[var(--color-accent-soft)]"
                              : "border-transparent hover:bg-[var(--color-bg-subtle)]",
                          )}
                        >
                          <Avatar name={`${m.firstName} ${m.lastName}`} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-semibold">
                              {m.firstName} {m.lastName}
                            </span>
                            <span className="block text-xs text-[var(--color-text-secondary)] tabular-nums">
                              {m.memberCode}
                            </span>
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
                    <p
                      role="alert"
                      className="rounded-lg border border-[var(--color-warning)]/35 bg-[var(--color-warning-bg)] p-3 text-sm text-[var(--color-warning-text)]"
                    >
                      Unpaid balance warning: {formatMoneyMinor(selectedBalance, state.branch.currency)} open. Check-in
                      remains allowed if active.{" "}
                      <Link
                        href={joinHref("payment", { memberId: selectedMember.id })}
                        className="font-semibold underline underline-offset-2"
                      >
                        Collect payment
                      </Link>
                    </p>
                  ) : null}

                  {selectedStatus === "active" ? (
                    <Button
                      type="button"
                      className="w-full"
                      onClick={() => {
                        const res = checkInMember(selectedMember.id);
                        setFeedback(
                          res.ok
                            ? `Checked in ${selectedMember.firstName} ${selectedMember.lastName}.`
                            : (res.error ?? "Check-in rejected."),
                        );
                      }}
                    >
                      Confirm check-in
                    </Button>
                  ) : can("attendance.override") ? (
                    <div className="space-y-2">
                      <p className="text-xs text-[var(--color-danger-text)]">
                        No active membership covering today. You may let them in with a reason:
                      </p>
                      <input
                        aria-label="Override reason"
                        placeholder="Required override reason..."
                        value={overrideReason}
                        onChange={(e) => setOverrideReason(e.target.value)}
                        className="field w-full"
                      />
                      <Button
                        type="button"
                        variant="danger"
                        className="w-full"
                        onClick={() => {
                          const problem = overrideReasonProblem(overrideReason);
                          if (problem) {
                            setFeedback(problem);
                            return;
                          }
                          const res = checkInMember(selectedMember.id, overrideReason);
                          setFeedback(
                            res.ok ? "Manual override check-in recorded." : (res.error ?? "Override rejected."),
                          );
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
                <span>Manual check-in available · Biometric device not connected (Demo Mode)</span>
              </p>
            </div>
          </Card>

          <Card id="activity-log" className="scroll-mt-24 space-y-4">
            <CardTitle>Activity log</CardTitle>
            <FilterBar
              active={sourceFilter !== "all"}
              onClear={clearFilters}
              view={
                <ViewCustomizer
                  sectionKey="attendance"
                  title="Attendance"
                  columns={[
                    { id: "source", label: "Check-in source / override" },
                    { id: "gymDay", label: "Time" },
                  ]}
                  filterOptions={[
                    { value: "all", label: "All activity" },
                    { value: "desk", label: "Desk check-ins only" },
                    { value: "manual_override", label: "Manual overrides only" },
                  ]}
                  onApplyFilter={(f) => setManualSourceFilter(f as "all" | "desk" | "manual_override")}
                />
              }
            >
              <FilterSelect
                label="Source"
                name="Filter attendance source"
                value={sourceFilter}
                neutral="all"
                onChange={(value) => setManualSourceFilter(value as "all" | "desk" | "manual_override")}
              >
                <option value="all">All activity</option>
                <option value="desk">Desk</option>
                <option value="manual_override">Manual override</option>
              </FilterSelect>
            </FilterBar>

            {filteredLog.length === 0 ? (
              <NoMatches what="check-ins" active={sourceFilter !== "all"} onClear={clearFilters} />
            ) : (
              <ul className="divide-y divide-[var(--color-border)] text-sm">
                {shownLog.rows.map((att) => {
                  const m = state.members.find((mem) => mem.id === att.memberId);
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
                          <p className="truncate font-medium text-[var(--color-text-primary)]">
                            {m ? `${m.firstName} ${m.lastName}` : att.memberId}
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
                          {formatWhen(att.checkedInAt, att.gymDay, state.todayGymDay, state.branch.timeZone)}
                        </span>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
            <ListFooter {...shownLog.footer} label="Show more check-ins" />
          </Card>
        </div>
      </SecondaryLayout>
    </div>
  );
}
