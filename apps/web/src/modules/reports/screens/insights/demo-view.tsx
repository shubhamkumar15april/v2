"use client";

import React from "react";
import Link from "next/link";
import { Activity, CreditCard, Fingerprint, Plus, RefreshCw, Users } from "lucide-react";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { useDemoStore } from "@/demo/demo-store";
import { formatMoneyMinor, formatDate } from "@/shared/lib/format";

export function DemoInsightsView() {
  const { state, getDerivedMemberStatus, getInvoiceOutstandingMinor } = useDemoStore();
  const activeMembers = state.members.filter((m) => getDerivedMemberStatus(m.id) === "active").length;
  const totalPaymentsMinor =
    state.payments.reduce((s, p) => s + p.amountMinor, 0) - state.refunds.reduce((s, r) => s + r.amountMinor, 0);
  const unpaidMinor = state.invoices
    .filter((i) => i.status !== "void")
    .reduce((s, i) => s + getInvoiceOutstandingMinor(i.id), 0);

  const dayCounts = new Map<string, number>();
  for (const a of state.attendance) {
    dayCounts.set(a.gymDay, (dayCounts.get(a.gymDay) ?? 0) + 1);
  }
  const series = Array.from(dayCounts.entries()).map(([day, count]) => ({ day, count }));
  const maxCount = Math.max(1, ...series.map((s) => s.count));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Analytics"
        subtitle={`${formatDate(state.todayGymDay)} · Your business, at a glance`}
        actions={
          <Button asChild>
            <Link href="/members/new">
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Add member</span>
            </Link>
          </Button>
        }
      />

      <div className="flex flex-wrap gap-2">
        <Button asChild variant="secondary">
          <Link href="/attendance">
            <Fingerprint className="h-4 w-4" aria-hidden="true" />
            <span>Open check-in desk</span>
          </Link>
        </Button>
        <Button asChild variant="secondary">
          <Link href="/billing">
            <CreditCard className="h-4 w-4" aria-hidden="true" />
            <span>Collect payment</span>
          </Link>
        </Button>
        <Button asChild variant="secondary">
          <Link href="/renewals">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Review renewals</span>
          </Link>
        </Button>
      </div>

      <section aria-label="Period metrics" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <Card className="space-y-3">
          <div className="flex items-center justify-between text-xs text-[var(--color-text-secondary)]">
            <span>Active members</span>
            <Users className="h-4 w-4" aria-hidden="true" />
          </div>
          <p className="font-display tabular-nums text-2xl font-bold">{activeMembers}</p>
          <p className="text-[11px] text-[var(--color-text-secondary)]">
            {state.members.length} total members · As recorded in Forge
          </p>
        </Card>
        <Card className="space-y-3">
          <div className="flex items-center justify-between text-xs text-[var(--color-text-secondary)]">
            <span>Net cash collected</span>
            <CreditCard className="h-4 w-4" aria-hidden="true" />
          </div>
          <p className="font-display tabular-nums text-2xl font-bold">
            {formatMoneyMinor(totalPaymentsMinor, state.branch.currency)}
          </p>
          <p className="text-[11px] text-[var(--color-text-secondary)]">As recorded in Forge; demo workspace</p>
        </Card>
        <Card className="space-y-3">
          <div className="flex items-center justify-between text-xs text-[var(--color-text-secondary)]">
            <span>Outstanding payments</span>
            <Activity className="h-4 w-4" aria-hidden="true" />
          </div>
          <p className="font-display tabular-nums text-2xl font-bold">
            {formatMoneyMinor(unpaidMinor, state.branch.currency)}
          </p>
          <p className="text-[11px] text-[var(--color-text-secondary)]">Unpaid invoices · demo records</p>
        </Card>
      </section>

      <Card className="space-y-4">
        <CardTitle>Attendance breakdown</CardTitle>
        {series.length === 0 ? (
          <p className="text-sm text-[var(--color-text-secondary)]">No attendance recorded yet.</p>
        ) : (
          <>
            <div className="space-y-2" role="img" aria-label="Daily attendance bar chart">
              {series.map((pt) => (
                <div key={pt.day} className="flex items-center gap-3 text-xs">
                  <span className="w-24 shrink-0 font-mono">{formatDate(pt.day)}</span>
                  <div className="h-4 flex-1 rounded bg-[var(--color-bg-subtle)]">
                    <div
                      className="h-4 rounded bg-[var(--color-accent)]"
                      style={{ width: `${pt.count > 0 ? Math.max(4, Math.round((pt.count / maxCount) * 100)) : 0}%` }}
                    />
                  </div>
                  <span className="tabular-nums w-10 text-right font-semibold">{pt.count}</span>
                </div>
              ))}
            </div>
            <div
              tabIndex={0}
              role="region"
              aria-label="Daily check-ins data table container"
              className="max-h-72 overflow-auto"
            >
              <table className="w-full text-left text-xs" aria-label="Daily check-ins data table">
                <thead>
                  <tr className="border-b border-[var(--color-border)] text-[var(--color-text-secondary)]">
                    <th className="py-1.5 pr-4">Day</th>
                    <th className="py-1.5">Check-ins</th>
                  </tr>
                </thead>
                <tbody>
                  {series.map((pt) => (
                    <tr key={pt.day} className="border-b border-[var(--color-border)]">
                      <td className="py-1.5 pr-4 font-mono">{formatDate(pt.day)}</td>
                      <td className="tabular-nums py-1.5 font-semibold">{pt.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
