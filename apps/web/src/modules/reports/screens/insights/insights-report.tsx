"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { Download, ShieldAlert } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Card, CardTitle } from "@/shared/ui/card";
import { downloadCsv } from "@/shared/lib/csv";
import { currencyDigits } from "@/shared/lib/money";
import { cn } from "@/shared/lib/utils";
import { formatDate, formatMoneyMinor } from "@/shared/lib/format";
import type { InsightsPeriod } from "../../api/reports";
import {
  checkInFigures,
  columnsOf,
  comparedWith,
  everyDay,
  formatAverage,
  type DayCount,
  type MoneyDay,
} from "../../lib/insights-model";
import { PeriodChart } from "./period-chart";

export const INSIGHTS_PERIODS: readonly { value: InsightsPeriod; label: string }[] = [
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "90d", label: "Last 90 days" },
  { value: "ytd", label: "This financial year" },
];

export const isInsightsPeriod = (value: string): value is InsightsPeriod =>
  INSIGHTS_PERIODS.some((period) => period.value === value);

export interface InsightsFigures {
  fromDay: string;
  toDay: string;
  currency: string;
  grossPaymentsMinor: number;
  refundsMinor: number;
  netCashCollectedMinor: number;
  /** Null where expenses are not kept (Demo Mode). */
  netExpensesMinor: number | null;
  attendanceSeries: DayCount[];
  /** Days with a payment or refund. Missing when the answer has no daily money. */
  moneySeries?: MoneyDay[];
  /** The same number of days just before. Missing for a financial year. */
  previous?: {
    fromDay: string;
    toDay: string;
    netCashCollectedMinor: number;
    netExpensesMinor: number | null;
    checkInsCount: number;
  };
  source: string;
  limitations: string;
  /** Null for a role that may not open the records check. */
  openRecordChecks: number | null;
}

/** Trends over a period: money in and out, and when members come. What needs doing today stays on the Gym desk. */
export function InsightsReport({
  figures,
  pageSize,
  compact,
}: {
  figures: InsightsFigures;
  pageSize: number;
  compact: boolean;
}) {
  const { fromDay, toDay, attendanceSeries, moneySeries, previous } = figures;
  const checkIns = useMemo(() => checkInFigures(attendanceSeries, fromDay, toDay), [attendanceSeries, fromDay, toDay]);
  const money = useMemo(
    () =>
      moneySeries
        ? everyDay(
            moneySeries.map((point) => ({ day: point.day, count: point.netCashCollectedMinor })),
            fromDay,
            toDay,
          )
        : null,
    [moneySeries, fromDay, toDay],
  );
  const moneyColumns = useMemo(() => (money ? columnsOf(money) : null), [money]);
  return (
    <div className="space-y-6">
      <section aria-label="Period metrics" className="grid gap-6 @3xl:grid-cols-2">
        <MoneyCard figures={figures} />
        <Card className="space-y-4">
          <CardTitle>Check-ins</CardTitle>
          <p className="font-display text-3xl font-bold tabular-nums text-[var(--color-text-primary)]">
            {checkIns.total}
          </p>
          {previous ? (
            <Compared
              text={comparedWith(checkIns.total, previous.checkInsCount, (count) => count.toLocaleString("en-IN"))}
              previous={previous}
            />
          ) : null}
          <dl className="divide-y divide-[var(--color-border)] text-sm">
            <Row label="Daily average" value={formatAverage(checkIns.dailyAverage)} />
            <Row
              label="Busiest day"
              value={
                checkIns.busiestDay
                  ? `${formatDate(checkIns.busiestDay.day)} (${checkIns.busiestDay.count})`
                  : "None yet"
              }
            />
          </dl>
        </Card>
      </section>

      {moneyColumns ? (
        <Card className="min-w-0 space-y-4">
          <CardTitle>{checkIns.weekly ? "Money collected by week" : "Money collected by day"}</CardTitle>
          {moneySeries?.length ? (
            <PeriodChart
              label="Money collected, after refunds"
              columns={moneyColumns}
              show={(minor) => formatMoneyMinor(minor, figures.currency)}
            />
          ) : (
            <p className="text-sm text-[var(--color-text-secondary)]">No payments recorded in this period.</p>
          )}
        </Card>
      ) : null}

      {checkIns.total === 0 ? (
        <Card className="space-y-2">
          <CardTitle>When members come</CardTitle>
          <p className="text-sm text-[var(--color-text-secondary)]">No check-ins recorded in this period.</p>
        </Card>
      ) : (
        <div className="grid gap-6 @3xl:grid-cols-3">
          <Card className={cn("min-w-0 space-y-4", checkIns.weekdays ? "@3xl:col-span-2" : "@3xl:col-span-3")}>
            <CardTitle>{checkIns.weekly ? "Check-ins by week" : "Check-ins by day"}</CardTitle>
            <PeriodChart label="Check-ins" columns={checkIns.columns} show={String} />
          </Card>
          {checkIns.weekdays ? <WeekdayCard weekdays={checkIns.weekdays} /> : null}
        </div>
      )}

      <FiguresTable
        checkIns={checkIns.days}
        money={money}
        currency={figures.currency}
        pageSize={pageSize}
        compact={compact}
      />

      {figures.openRecordChecks ? (
        <Link
          href="/admin/reconciliation"
          className="flex items-center gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-warning-bg)] p-4 text-sm font-medium text-[var(--color-warning-text)] hover:underline"
        >
          <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
          {figures.openRecordChecks === 1
            ? "1 record check is open, so a figure here may change."
            : `${figures.openRecordChecks} record checks are open, so figures here may change.`}
        </Link>
      ) : null}

      <p className="text-xs text-[var(--color-text-secondary)]">
        {formatDate(fromDay)} to {formatDate(toDay)}. Source: {figures.source}. {figures.limitations}
      </p>
    </div>
  );
}

function Row({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div
      className={cn(
        "flex items-baseline justify-between gap-4 py-2.5",
        strong && "font-semibold text-[var(--color-text-primary)]",
      )}
    >
      <dt className={strong ? undefined : "text-[var(--color-text-secondary)]"}>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

function Compared({ text, previous }: { text: string; previous: { fromDay: string; toDay: string } }) {
  return (
    <p className="text-xs text-[var(--color-text-secondary)] tabular-nums">
      {text} the days before ({formatDate(previous.fromDay)} to {formatDate(previous.toDay)})
    </p>
  );
}

/** One statement instead of separate cards for figures that are parts of each other. */
function MoneyCard({ figures }: { figures: InsightsFigures }) {
  const { netCashCollectedMinor: net, netExpensesMinor: expenses, previous } = figures;
  const money = (minor: number) => formatMoneyMinor(minor, figures.currency);
  const left = net - (expenses ?? 0);
  return (
    <Card className="space-y-4">
      <CardTitle>Money</CardTitle>
      <p className="font-display text-3xl font-bold tabular-nums text-[var(--color-text-primary)]">
        {money(left)}
        <span className="ml-2 font-sans text-sm font-medium text-[var(--color-text-secondary)]">
          {expenses === null ? "collected after refunds" : "left after expenses"}
        </span>
      </p>
      {previous ? (
        <Compared
          text={comparedWith(left, previous.netCashCollectedMinor - (previous.netExpensesMinor ?? 0), money)}
          previous={previous}
        />
      ) : null}
      <dl className="divide-y divide-[var(--color-border)] text-sm">
        <Row label="Payments received" value={money(figures.grossPaymentsMinor)} />
        <Row label="Refunds" value={money(figures.refundsMinor === 0 ? 0 : -figures.refundsMinor)} />
        <Row label="Net collected" value={money(net)} strong />
        {expenses === null ? null : <Row label="Expenses" value={money(expenses === 0 ? 0 : -expenses)} />}
      </dl>
    </Card>
  );
}

function WeekdayCard({ weekdays }: { weekdays: { label: string; average: number }[] }) {
  const highest = Math.max(1, ...weekdays.map((day) => day.average));
  return (
    <Card className="space-y-4">
      <div>
        <CardTitle>Usual week</CardTitle>
        <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">Average check-ins on each weekday</p>
      </div>
      <ul className="space-y-3">
        {weekdays.map((day) => (
          <li key={day.label} className="flex items-center gap-3 text-xs">
            <span className="w-8 shrink-0 text-[var(--color-text-secondary)]">{day.label}</span>
            <span aria-hidden="true" className="h-3 flex-1">
              <span
                className="block h-3 rounded-r bg-[var(--color-chart)]"
                style={{ width: `${(day.average / highest) * 100}%` }}
              />
            </span>
            <span className="w-9 shrink-0 text-right font-semibold tabular-nums">{formatAverage(day.average)}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Every day of the period. The download is made here from what is on screen, so it asks nothing of the server. */
function FiguresTable({
  checkIns,
  money,
  currency,
  pageSize,
  compact,
}: {
  checkIns: DayCount[];
  money: DayCount[] | null;
  currency: string;
  pageSize: number;
  compact: boolean;
}) {
  const [all, setAll] = useState(false);
  const days = checkIns.map((point, i) => ({ ...point, netMinor: money?.[i]?.count ?? 0 })).reverse();
  const rows = all ? days : days.slice(0, pageSize);
  const cell = cn("tabular-nums", compact && "py-1");
  const download = () => {
    const header = ["Day", ...(money ? [`Net collected (${currency})`] : []), "Check-ins"];
    const lines = days.map((point) => [
      point.day,
      ...(money ? [point.netMinor / 10 ** currencyDigits(currency)] : []),
      point.count,
    ]);
    downloadCsv(`forge-analytics-${days[days.length - 1]?.day}-to-${days[0]?.day}.csv`, [header, ...lines]);
  };
  return (
    <Card>
      <details className="text-sm">
        <summary className="cursor-pointer font-medium text-[var(--color-accent-text)]">Show figures</summary>
        <div
          tabIndex={0}
          role="region"
          aria-label="Daily figures data table container"
          className="mt-3 max-h-72 overflow-auto"
        >
          <table className="data-table" aria-label="Daily figures data table">
            <thead>
              <tr>
                <th>Day</th>
                {money ? <th>Net collected</th> : null}
                <th>Check-ins</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((point) => (
                <tr key={point.day}>
                  <td className={cell}>{formatDate(point.day)}</td>
                  {money ? <td className={cell}>{formatMoneyMinor(point.netMinor, currency)}</td> : null}
                  <td className={cell}>{point.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button type="button" variant="secondary" size="sm" allowOffline onClick={download}>
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Download these figures (CSV)</span>
          </Button>
          {rows.length < days.length ? (
            <button
              type="button"
              onClick={() => setAll(true)}
              className="text-xs font-semibold text-[var(--color-accent-text)] underline"
            >
              Show all {days.length} days
            </button>
          ) : null}
        </div>
      </details>
    </Card>
  );
}
