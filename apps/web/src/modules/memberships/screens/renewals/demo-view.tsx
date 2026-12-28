"use client";

import React, { useState } from "react";
import Link from "next/link";
import { PageHeader } from "@/shared/layout/page-header";
import { ATTENDANCE_MENU, SecondaryLayout } from "@/shared/navigation";
import { Avatar } from "@/shared/ui/avatar";
import { Card } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { useDemoStore } from "@/demo/demo-store";
import { diffDaysIso, formatMoneyMinor, formatDate, formatStatus } from "@/shared/lib/format";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import { useCustomization } from "@/shared/customization/preferences";
import { cn } from "@/shared/lib/utils";
import { ListFooter, useShownRows } from "@/shared/ui/list-footer";
import { TableRegion } from "@/shared/ui/table-region";
import { NoMatches } from "@/shared/ui/empty-state";
import { CalendarCheck } from "lucide-react";
import { FilterBar, FilterSelect } from "@/shared/ui/filter-bar";

export function DemoRenewalsView() {
  const { state, renewMembership } = useDemoStore();
  const { prefs } = useCustomization();
  const renView = prefs.views.renewals;
  const [manualWindowDays, setManualWindowDays] = useState<number | null>(null);
  const windowDays = manualWindowDays ?? (Number(renView.defaultFilter) || 14);
  const [feedback, setFeedback] = useState<string | null>(null);

  const due = state.memberships.filter((ms) => {
    if (ms.status !== "active" && ms.status !== "expired") return false;
    if (ms.cancelEffectiveDate) return false;
    if (state.memberships.some((other) => other.previousMembershipId === ms.id)) return false;
    const delta = diffDaysIso(ms.endDate, state.todayGymDay);
    return delta >= -windowDays && delta <= windowDays;
  });

  const shown = useShownRows(due, renView.pageSize);
  const clearFilters = () => setManualWindowDays(14);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Renewals"
        subtitle={`A daily follow-up queue for expired and expiring memberships (±${windowDays}-day window).`}
      />
      <SecondaryLayout menu={ATTENDANCE_MENU} basePath="/attendance">
        {feedback ? (
          <p
            role="status"
            className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-sm"
          >
            {feedback}
          </p>
        ) : null}

        <Card className="space-y-4">
          <FilterBar
            active={windowDays !== 14}
            onClear={clearFilters}
            view={
              <ViewCustomizer
                sectionKey="renewals"
                title="Renewals"
                columns={[
                  { id: "memberCode", label: "Member code" },
                  { id: "expiry", label: "Expiry date" },
                ]}
                filterOptions={[
                  { value: "7", label: "±7 days" },
                  { value: "14", label: "±14 days" },
                  { value: "30", label: "±30 days" },
                ]}
                onApplyFilter={(f) => setManualWindowDays(Number(f) || 14)}
              />
            }
          >
            <FilterSelect
              label="Window"
              value={windowDays}
              neutral={14}
              onChange={(value) => setManualWindowDays(Number(value))}
            >
              <option value={7}>±7 days</option>
              <option value={14}>±14 days</option>
              <option value={30}>±30 days</option>
            </FilterSelect>
          </FilterBar>
          {due.length === 0 ? (
            <NoMatches
              what="renewals"
              empty="No renewals due in this window"
              active={windowDays !== 14}
              onClear={clearFilters}
              icon={CalendarCheck}
            />
          ) : (
            <>
              <TableRegion label="Renewals due table">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Member</th>
                      <th>Membership</th>
                      {!renView.hiddenColumns.includes("expiry") ? <th>Expiry</th> : null}
                      <th>Status</th>
                      <th className="text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.rows.map((ms) => {
                      const member = state.members.find((m) => m.id === ms.memberId);
                      const name = member ? `${member.firstName} ${member.lastName}` : ms.memberId;
                      const plan = state.plans.find((p) => p.versions.some((v) => v.id === ms.planVersionId));
                      const cellPad = renView.density === "compact" ? "py-2" : "";
                      return (
                        <tr key={ms.id} className="stack-row">
                          <td className={cn("cell-lead", cellPad)}>
                            <div className="flex items-center gap-3">
                              <Avatar name={name} />
                              <div>
                                <Link
                                  href={`/members/view?id=${ms.memberId}`}
                                  className="font-semibold text-[var(--color-text-primary)] hover:text-[var(--color-accent-text)] hover:underline"
                                >
                                  {name}
                                </Link>
                                {!renView.hiddenColumns.includes("memberCode") && member?.memberCode ? (
                                  <p className="tabular-nums text-xs text-[var(--color-text-secondary)]">
                                    {member.memberCode}
                                  </p>
                                ) : member?.email ? (
                                  <p className="text-xs text-[var(--color-text-secondary)]">{member.email}</p>
                                ) : null}
                              </div>
                            </div>
                          </td>
                          <td className={cn("cell-detail font-medium text-[var(--color-text-primary)]", cellPad)}>
                            {plan?.name ?? "Plan"}
                          </td>
                          {!renView.hiddenColumns.includes("expiry") ? (
                            <td
                              data-label="Expires"
                              className={cn("cell-note tabular-nums text-[var(--color-text-primary)]", cellPad)}
                            >
                              {formatDate(ms.endDate)}
                            </td>
                          ) : null}
                          <td className={cn("cell-figure", cellPad)}>
                            <StatusBadge
                              tone={ms.status === "active" ? "active" : ms.status === "expired" ? "danger" : "warning"}
                              label={formatStatus(ms.status)}
                            />
                          </td>
                          <td className={cn("cell-action text-right", cellPad)}>
                            <Button
                              size="sm"
                              variant="secondary"
                              type="button"
                              onClick={() => {
                                const targetVersion = plan?.currentVersionId ?? ms.planVersionId;
                                const res = renewMembership({ membershipId: ms.id, planVersionId: targetVersion });
                                setFeedback(
                                  res.ok && res.data
                                    ? `Renewed ${member?.firstName ?? ""} — invoice ${res.data.invoice.number} (${formatMoneyMinor(res.data.invoice.totalMinor, res.data.invoice.currency)}, open in Billing).`
                                    : (res.error ?? "Renewal failed."),
                                );
                              }}
                            >
                              Renew now
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </TableRegion>
              <ListFooter {...shown.footer} label="Show more renewals" />
            </>
          )}
        </Card>
      </SecondaryLayout>
    </div>
  );
}
