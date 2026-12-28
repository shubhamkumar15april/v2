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
    const money = [
      ...state.payments.map((p) => ({ day: localDay.format(new Date(p.receivedAt)), paid: p.amountMinor, back: 0 })),
      ...state.refunds.map((r) => ({ day: localDay.format(new Date(r.createdAt)), paid: 0, back: r.amountMinor })),
    ];
    const between = (from: string, to: string) => {
      const inPeriod = ({ day }: { day: string }) => day >= from && day <= to;
      const entries = money.filter(inPeriod);
      const visits = state.attendance.map((visit) => ({ day: visit.gymDay })).filter(inPeriod);
      const gross = entries.reduce((sum, entry) => sum + entry.paid, 0);
      const refunds = entries.reduce((sum, entry) => sum + entry.back, 0);
      return { entries, visits, gross, refunds };
    };
    const byDay = <T extends { day: string }>(rows: T[], amount: (row: T) => number) => {
      const days = new Map<string, number>();
      for (const row of rows) days.set(row.day, (days.get(row.day) ?? 0) + amount(row));
      return Array.from(days);
    };
    const now = between(fromDay, toDay);
    const previousFrom = period === "ytd" ? null : addDaysIso(fromDay, -PERIOD_DAYS[period]);
    const previousTo = addDaysIso(fromDay, -1);
    const before = previousFrom ? between(previousFrom, previousTo) : null;
    return {
      fromDay,
      toDay,
      currency: state.branch.currency,
      grossPaymentsMinor: now.gross,
      refundsMinor: now.refunds,
      netCashCollectedMinor: now.gross - now.refunds,
      netExpensesMinor: null,
      attendanceSeries: byDay(now.visits, () => 1).map(([day, count]) => ({ day, count })),
      moneySeries: byDay(now.entries, (entry) => entry.paid - entry.back).map(([day, netCashCollectedMinor]) => ({
        day,
        netCashCollectedMinor,
      })),
      ...(previousFrom && before
        ? {
            previous: {
              fromDay: previousFrom,
              toDay: previousTo,
              netCashCollectedMinor: before.gross - before.refunds,
              netExpensesMinor: null,
              checkInsCount: before.visits.length,
            },
          }
        : {}),
      source: "payments, refunds, attendance",
      limitations: "As recorded in Forge; demo records.",
      openRecordChecks: null,
    };
  }, [fromDay, period, state.attendance, state.branch, state.payments, state.refunds, toDay]);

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
