"use client";

import React from "react";
import { Card, CardTitle } from "@/shared/ui/card";
import { StatusBadge } from "@/shared/ui/status-badge";
import { formatDate, formatMoneyMinor } from "@/shared/lib/format";
import type { BranchOverviewItem, BranchOverviewTotal } from "../api/branches";
import {
  COMPARISON_PERIODS,
  classFillPercent,
  type ComparisonFigures,
  type ComparisonPeriod,
} from "../lib/branch-comparison";
import { SegmentedControl } from "@/shared/ui/segmented-control";

const COLUMNS = [
  "Active members",
  "Check-ins",
  "Payments less refunds",
  "Expenses",
  "New members",
  "Renewals",
  "Expiring soon",
  "Class places filled",
  "Open money checks",
];

const count = (value: number) => value.toLocaleString("en-IN");

function FigureCells({ row, currency }: { row: ComparisonFigures; currency: string }) {
  const fill = classFillPercent(row);
  const cell = "text-right tabular-nums";
  return (
    <>
      <td className={cell}>{count(row.activeMembers)}</td>
      <td className={cell}>{count(row.checkIns)}</td>
      <td className={cell}>
        {formatMoneyMinor(row.paymentsMinor - row.refundsMinor, currency)}
        {row.refundsMinor > 0 ? (
          <span className="block text-[11px] text-[var(--color-text-secondary)]">
            {formatMoneyMinor(row.refundsMinor, currency)} refunded
          </span>
        ) : null}
      </td>
      <td className={cell}>{formatMoneyMinor(row.expensesMinor, currency)}</td>
      <td className={cell}>{row.newMembers}</td>
      <td className={cell}>{row.renewals}</td>
      <td className={cell}>{row.expiringSoon}</td>
      <td className={cell}>
        {fill === null ? (
          <span className="text-[var(--color-text-secondary)]">No classes</span>
        ) : (
          <>
            {fill}%
            <span className="block text-[11px] text-[var(--color-text-secondary)]">
              {count(row.classBooked)} of {count(row.classCapacity)}
            </span>
          </>
        )}
      </td>
      <td className={cell}>{row.openIncidents}</td>
    </>
  );
}

export function PeriodPicker({
  value,
  onChange,
}: {
  value: ComparisonPeriod;
  onChange: (period: ComparisonPeriod) => void;
}) {
  return (
    <SegmentedControl
      label="Period"
      value={value}
      options={COMPARISON_PERIODS.map((period) => ({ value: period.id, label: period.label }))}
      onChange={onChange}
    />
  );
}

const branchCount = (branches: number) => `${branches} ${branches === 1 ? "branch" : "branches"}`;

/** What all branches took in and spent, one line of figures for each currency. */
export function BranchTotals({ totals }: { totals: readonly BranchOverviewTotal[] }) {
  return (
    <Card className="space-y-4">
      <CardTitle>All branches together</CardTitle>
      {totals.map((total) => {
        const received = total.paymentsMinor - total.refundsMinor;
        const figures = [
          ["Payments less refunds", formatMoneyMinor(received, total.currency)],
          ["Expenses", formatMoneyMinor(total.expensesMinor, total.currency)],
          ["Left after expenses", formatMoneyMinor(received - total.expensesMinor, total.currency)],
          ["Active members", count(total.activeMembers)],
          ["Check-ins", count(total.checkIns)],
        ];
        return (
          <section key={total.currency} aria-label={`All branches in ${total.currency}`}>
            <p className="text-xs text-[var(--color-text-secondary)]">
              {total.currency} · {branchCount(total.branches)}
            </p>
            <dl className="mt-2 grid grid-cols-2 gap-3 @xl:grid-cols-3 @3xl:grid-cols-5">
              {figures.map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs text-[var(--color-text-secondary)]">{label}</dt>
                  <dd className="text-lg font-semibold tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
          </section>
        );
      })}
      {totals.length > 1 ? (
        <p className="text-xs text-[var(--color-text-secondary)]">
          Your branches use different currencies, so each currency has its own total. They are never added together.
        </p>
      ) : null}
    </Card>
  );
}

/** One row per branch, and a total for each currency more than one branch uses. */
export function BranchComparisonTable({
  items,
  totals = [],
  footnote,
  onOpen,
  busy = false,
}: {
  items: readonly BranchOverviewItem[];
  totals?: readonly BranchOverviewTotal[];
  footnote: string;
  /** Opens a branch's gym desk. */
  onOpen: (item: BranchOverviewItem) => void;
  busy?: boolean;
}) {
  return (
    <Card className="space-y-4">
      <CardTitle>Branches side by side</CardTitle>
      <div className="overflow-x-auto">
        <table className="data-table min-w-[66rem]">
          <thead>
            <tr>
              <th scope="col" className="min-w-48">
                Branch
              </th>
              {COLUMNS.map((column) => (
                <th key={column} scope="col" className="text-right">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.branchId}>
                <th scope="row" className="text-left font-normal">
                  <span className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onOpen(item)}
                      aria-label={`Open the gym desk of ${item.name}`}
                      className="font-semibold text-[var(--color-accent-text)] hover:underline disabled:opacity-50"
                    >
                      {item.name}
                    </button>
                    {item.closedAt ? <StatusBadge tone="neutral" label="Closed" /> : null}
                  </span>
                  <span className="block text-[11px] text-[var(--color-text-secondary)]">
                    {item.currency} · {formatDate(item.fromDay)} to {formatDate(item.toDay)}
                  </span>
                </th>
                <FigureCells row={item} currency={item.currency} />
              </tr>
            ))}
          </tbody>
          <tfoot>
            {totals
              .filter((total) => total.branches > 1)
              .map((total) => (
                <tr
                  key={total.currency}
                  className="border-t border-[var(--color-border-strong)] bg-[var(--color-bg-subtle)] font-semibold"
                >
                  <th scope="row" className="text-left">
                    {total.currency} total
                    <span className="block text-[11px] font-normal text-[var(--color-text-secondary)]">
                      {branchCount(total.branches)}
                    </span>
                  </th>
                  <FigureCells row={total} currency={total.currency} />
                </tr>
              ))}
          </tfoot>
        </table>
      </div>
      <p className="text-xs text-[var(--color-text-secondary)]">
        {footnote} Each branch uses its own time zone and currency, so money is only added up for branches that share a
        currency. Active members, memberships expiring soon and open money checks are as of now, whatever the period.
      </p>
    </Card>
  );
}
