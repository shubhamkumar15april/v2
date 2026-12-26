"use client";

import React, { useMemo, useState } from "react";
import { useDemoStore } from "@/demo/demo-store";
import { useCustomization } from "@/shared/customization/preferences";
import { addDaysIso, formatDate } from "@/shared/lib/format";
import type { InsightsPeriod } from "../../api/reports";
import { periodWindow } from "../../lib/report-periods";
import { InsightsHeader } from "./insights-header";
import { InsightsReport, isInsightsPeriod } from "./insights-report";

const PERIOD_DAYS = { "7d": 7, "30d": 30, "90d": 90 } as const;

export function DemoInsightsView() {
  const { state } = useDemoStore();
  const { prefs } = useCustomization();
  const insView = prefs.views.insights;
  const [chosen, setChosen] = useState<InsightsPeriod | null>(null);
  const period = chosen ?? (isInsightsPeriod(insView.defaultFilter) ? insView.defaultFilter : "30d");
  const toDay = state.todayGymDay;
  const fromDay =
    period === "ytd"
      ? periodWindow("this_year", toDay, state.branch.financialYearStartMonth).fromDay
      : addDaysIso(toDay, 1 - PERIOD_DAYS[period]);

  const figures = useMemo(() => {
    const localDay = new Intl.DateTimeFormat("en-CA", { timeZone: state.branch.timeZone });
    const inPeriod = (day: string) => day >= fromDay && day <= toDay;
    const sumOf = (rows: { amountMinor: number; at: string }[]) =>
      rows.filter((row) => inPeriod(localDay.format(new Date(row.at)))).reduce((sum, row) => sum + row.amountMinor, 0);
    const received = sumOf(state.payments.map((p) => ({ amountMinor: p.amountMinor, at: p.receivedAt })));
    const refunded = sumOf(state.refunds.map((r) => ({ amountMinor: r.amountMinor, at: r.createdAt })));
    const counts = new Map<string, number>();
    for (const visit of state.attendance) {
      if (inPeriod(visit.gymDay)) counts.set(visit.gymDay, (counts.get(visit.gymDay) ?? 0) + 1);
    }
    return {
      fromDay,
      toDay,
      currency: state.branch.currency,
      grossPaymentsMinor: received,
      refundsMinor: refunded,
      netCashCollectedMinor: received - refunded,
      netExpensesMinor: null,
      attendanceSeries: Array.from(counts, ([day, count]) => ({ day, count })),
      source: "payments, refunds, attendance",
      limitations: "As recorded in Forge; demo records.",
      openRecordChecks: null,
    };
  }, [fromDay, state.attendance, state.branch, state.payments, state.refunds, toDay]);

  return (
    <div className="space-y-6">
      <InsightsHeader
        subtitle={`Trends from ${formatDate(fromDay)} to ${formatDate(toDay)}`}
        period={period}
        onPeriod={setChosen}
      />
      <InsightsReport figures={figures} pageSize={insView.pageSize} compact={insView.density === "compact"} />
    </div>
  );
}
