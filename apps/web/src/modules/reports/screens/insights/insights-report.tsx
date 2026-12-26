"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import { cn } from "@/shared/lib/utils";
import { formatDate, formatMoneyMinor } from "@/shared/lib/format";
import type { InsightsPeriod } from "../../api/reports";
import { checkInFigures, formatAverage, type CheckInColumn, type DayCount } from "../../lib/insights-model";

export const INSIGHTS_PERIODS: readonly { value: InsightsPeriod; label: string }[] = [
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "90d", label: "Last 90 days" },
  { value: "ytd", label: "Financial YTD" },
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
  const { fromDay, toDay, attendanceSeries } = figures;
  const checkIns = useMemo(() => checkInFigures(attendanceSeries, fromDay, toDay), [attendanceSeries, fromDay, toDay]);
  return (
    <div className="space-y-6">
      <section aria-label="Period metrics" className="grid gap-6 @3xl:grid-cols-2">
        <MoneyCard figures={figures} />
        <Card className="space-y-4">
          <CardTitle>Check-ins</CardTitle>
          <p className="font-display text-3xl font-bold tabular-nums text-[var(--color-text-primary)]">
            {checkIns.total}
          </p>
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

      {checkIns.total === 0 ? (
        <Card className="space-y-2">
          <CardTitle>When members come</CardTitle>
          <p className="text-sm text-[var(--color-text-secondary)]">No check-ins recorded in this period.</p>
        </Card>
      ) : (
        <div className="grid gap-6 @3xl:grid-cols-3">
          <Card className={cn("min-w-0 space-y-4", checkIns.weekdays ? "@3xl:col-span-2" : "@3xl:col-span-3")}>
            <CardTitle>{checkIns.weekly ? "Check-ins by week" : "Check-ins by day"}</CardTitle>
            <CheckInChart columns={checkIns.columns} />
            <FiguresTable days={checkIns.days} pageSize={pageSize} compact={compact} />
          </Card>
          {checkIns.weekdays ? <WeekdayCard weekdays={checkIns.weekdays} /> : null}
        </div>
      )}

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

/** One statement instead of separate cards for figures that are parts of each other. */
function MoneyCard({ figures }: { figures: InsightsFigures }) {
  const { netCashCollectedMinor: net, netExpensesMinor: expenses } = figures;
  const money = (minor: number) => formatMoneyMinor(minor, figures.currency);
  return (
    <Card className="space-y-4">
      <CardTitle>Money</CardTitle>
      <p className="font-display text-3xl font-bold tabular-nums text-[var(--color-text-primary)]">
        {money(expenses === null ? net : net - expenses)}
        <span className="ml-2 font-sans text-sm font-medium text-[var(--color-text-secondary)]">
          {expenses === null ? "collected after refunds" : "left after expenses"}
        </span>
      </p>
      <dl className="divide-y divide-[var(--color-border)] text-sm">
        <Row label="Payments received" value={money(figures.grossPaymentsMinor)} />
        <Row label="Refunds" value={money(figures.refundsMinor === 0 ? 0 : -figures.refundsMinor)} />
        <Row label="Net collected" value={money(net)} strong />
        {expenses === null ? null : <Row label="Expenses" value={money(expenses === 0 ? 0 : -expenses)} />}
      </dl>
    </Card>
  );
}

const columnLabel = (column: CheckInColumn) =>
  column.fromDay === column.toDay
    ? formatDate(column.fromDay)
    : `${formatDate(column.fromDay)} to ${formatDate(column.toDay)}`;

function CheckInChart({ columns }: { columns: CheckInColumn[] }) {
  const [hovered, setHovered] = useState<number | null>(null);
  const highest = Math.max(1, ...columns.map((column) => column.count));
  const peak = columns.reduce((best, column, i) => (column.count > (columns[best]?.count ?? 0) ? i : best), 0);
  const shown = columns[hovered ?? peak];
  const first = columns[0];
  const last = columns[columns.length - 1];
  if (!shown || !first || !last) return null;
  return (
    <div className="space-y-2">
      <p className="text-xs text-[var(--color-text-secondary)] tabular-nums">
        {hovered === null ? "Highest: " : ""}
        <span className="font-semibold text-[var(--color-text-primary)]">{shown.count}</span> on {columnLabel(shown)}
      </p>
      <div
        role="img"
        aria-label={`Check-ins from ${formatDate(first.fromDay)} to ${formatDate(last.toDay)}. Highest: ${columns[peak]?.count ?? 0} on ${columnLabel(columns[peak] ?? first)}.`}
        className="flex h-48 items-stretch gap-0.5 border-b border-[var(--color-border-strong)]"
        onMouseLeave={() => setHovered(null)}
      >
        {columns.map((column, i) => (
          <div
            key={column.fromDay}
            className="flex min-w-0 flex-1 items-end justify-center"
            onMouseEnter={() => setHovered(i)}
          >
            <div
              className={cn(
                "w-full max-w-6 rounded-t bg-[var(--color-chart)]",
                hovered !== null && hovered !== i && "opacity-50",
              )}
              style={{ height: column.count > 0 ? `${Math.max(2, (column.count / highest) * 100)}%` : 0 }}
            />
          </div>
        ))}
      </div>
      <div className="flex justify-between text-[11px] text-[var(--color-text-secondary)] tabular-nums">
        <span>{formatDate(first.fromDay)}</span>
        <span>{formatDate(last.toDay)}</span>
      </div>
    </div>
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

function FiguresTable({ days, pageSize, compact }: { days: DayCount[]; pageSize: number; compact: boolean }) {
  const [all, setAll] = useState(false);
  const newestFirst = [...days].reverse();
  const rows = all ? newestFirst : newestFirst.slice(0, pageSize);
  const cell = cn("tabular-nums", compact && "py-1");
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-medium text-[var(--color-accent-text)]">Show figures</summary>
      <div
        tabIndex={0}
        role="region"
        aria-label="Daily check-ins data table container"
        className="mt-3 max-h-72 overflow-auto"
      >
        <table className="data-table" aria-label="Daily check-ins data table">
          <thead>
            <tr>
              <th>Day</th>
              <th>Check-ins</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((point) => (
              <tr key={point.day}>
                <td className={cell}>{formatDate(point.day)}</td>
                <td className={cn(cell, "font-semibold")}>{point.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length < days.length ? (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="mt-2 text-xs font-semibold text-[var(--color-accent-text)] underline"
        >
          Show all {days.length} days
        </button>
      ) : null}
    </details>
  );
}
