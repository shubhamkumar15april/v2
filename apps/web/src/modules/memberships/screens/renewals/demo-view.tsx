"use client";

import React, { useState } from "react";
import Link from "next/link";
import { PageHeader } from "@/shared/layout/page-header";
import { Card } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { useDemoStore } from "@/demo/demo-store";
import { diffDaysIso, formatMoneyMinor, formatDate } from "@/shared/lib/format";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import { useCustomization } from "@/shared/customization/preferences";
import { cn } from "@/shared/lib/utils";
import { getInitials } from "./shared";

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

  return (
    <div className="space-y-6">
      <PageHeader
        title="Renewals"
        subtitle={`A daily follow-up queue for expired and expiring memberships (±${windowDays}-day window).`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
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
            <label className="flex items-center gap-2 text-xs font-medium text-[var(--color-text-secondary)]">
              <span>Window</span>
              <select
                value={windowDays}
                onChange={(e) => setManualWindowDays(Number(e.target.value))}
                className="min-h-11 rounded-lg border border-[var(--color-border)] px-3 py-1.5 text-sm text-[var(--color-text-primary)]"
              >
                <option value={7}>±7 days</option>
                <option value={14}>±14 days</option>
                <option value={30}>±30 days</option>
              </select>
            </label>
          </div>
        }
      />

      {feedback ? (
        <p
          role="status"
          className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-sm"
        >
          {feedback}
        </p>
      ) : null}

      {due.length === 0 ? (
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">No renewals currently due.</p>
        </Card>
      ) : (
        <Card className="p-0">
          <div tabIndex={0} role="region" aria-label="Renewals due table" className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--color-border)] text-xs text-[var(--color-text-secondary)]">
                  <th className="px-5 py-3 font-medium">Member</th>
                  <th className="px-4 py-3 font-medium">Membership</th>
                  {!renView.hiddenColumns.includes("expiry") ? <th className="px-4 py-3 font-medium">Expiry</th> : null}
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-5 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border)]">
                {due.slice(0, renView.pageSize).map((ms) => {
                  const member = state.members.find((m) => m.id === ms.memberId);
                  const name = member ? `${member.firstName} ${member.lastName}` : ms.memberId;
                  const plan = state.plans.find((p) => p.versions.some((v) => v.id === ms.planVersionId));
                  const cellPad = renView.density === "compact" ? "py-2" : "py-3.5";
                  return (
                    <tr key={ms.id} className="hover:bg-[var(--color-bg-subtle)]/40">
                      <td className={cn("px-5", cellPad)}>
                        <div className="flex items-center gap-3">
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--color-accent-soft)] text-xs font-bold text-[var(--color-accent-text)]">
                            {getInitials(name)}
                          </span>
                          <div>
                            <Link
                              href={`/members/view?id=${ms.memberId}`}
                              className="font-semibold text-[var(--color-text-primary)] hover:text-[var(--color-accent-text)] hover:underline"
                            >
                              {name}
                            </Link>
                            {!renView.hiddenColumns.includes("memberCode") && member?.memberCode ? (
                              <p className="font-mono text-xs text-[var(--color-text-secondary)]">
                                {member.memberCode}
                              </p>
                            ) : member?.email ? (
                              <p className="text-xs text-[var(--color-text-secondary)]">{member.email}</p>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      <td className={cn("px-4 text-xs font-medium text-[var(--color-text-primary)]", cellPad)}>
                        {plan?.name ?? "Plan"}
                      </td>
                      {!renView.hiddenColumns.includes("expiry") ? (
                        <td className={cn("tabular-nums px-4 text-xs text-[var(--color-text-primary)]", cellPad)}>
                          {formatDate(ms.endDate)}
                        </td>
                      ) : null}
                      <td className={cn("px-4", cellPad)}>
                        <StatusBadge tone={ms.status === "active" ? "active" : "warning"} label={ms.status} />
                      </td>
                      <td className={cn("px-5 text-right", cellPad)}>
                        <Button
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
          </div>
        </Card>
      )}
    </div>
  );
}
