"use client";

import React, { useState } from "react";
import { cn } from "@/shared/lib/utils";
import { formatDate } from "@/shared/lib/format";
import type { PeriodColumn } from "../../lib/insights-model";

const columnLabel = (column: PeriodColumn) =>
  column.fromDay === column.toDay
    ? formatDate(column.fromDay)
    : `${formatDate(column.fromDay)} to ${formatDate(column.toDay)}`;

/**
 * One measure over the period. The line above it reads out one column: the highest, or the one pointed at, tapped, or
 * reached with the arrow keys. Every value is in the figures table as well.
 */
export function PeriodChart({
  label,
  columns,
  show,
}: {
  label: string;
  columns: PeriodColumn[];
  show: (value: number) => string;
}) {
  const [chosen, setChosen] = useState<number | null>(null);
  const highest = Math.max(1, ...columns.map((column) => column.count));
  const peak = columns.reduce((best, column, i) => (column.count > (columns[best]?.count ?? 0) ? i : best), 0);
  const at = Math.min(chosen ?? peak, columns.length - 1);
  const shown = columns[at];
  const first = columns[0];
  const last = columns[columns.length - 1];
  if (!shown || !first || !last) return null;
  const readout = `${chosen === null ? "Highest: " : ""}${show(shown.count)} on ${columnLabel(shown)}`;

  const onKeyDown = (event: React.KeyboardEvent) => {
    const next = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: columns.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setChosen(Math.max(0, Math.min(columns.length - 1, next)));
  };

  return (
    <div className="space-y-2">
      <p className="text-xs text-[var(--color-text-secondary)] tabular-nums">
        {chosen === null ? "Highest: " : ""}
        <span className="font-semibold text-[var(--color-text-primary)]">{show(shown.count)}</span> on{" "}
        {columnLabel(shown)}
      </p>
      <div
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={1}
        aria-valuemax={columns.length}
        aria-valuenow={at + 1}
        aria-valuetext={readout}
        onKeyDown={onKeyDown}
        onBlur={() => setChosen(null)}
        onPointerLeave={(event) => {
          // A tap ends with this too; what was tapped stays until something else is.
          if (event.pointerType === "mouse") setChosen(null);
        }}
        className="flex h-48 items-stretch gap-0.5 rounded-t border-b border-[var(--color-border-strong)] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--color-accent-text)]"
      >
        {columns.map((column, i) => (
          <div
            key={column.fromDay}
            className="flex min-w-0 flex-1 items-end justify-center"
            onPointerEnter={() => setChosen(i)}
          >
            <div
              className={cn(
                "w-full max-w-6 rounded-t bg-[var(--color-chart)]",
                chosen !== null && at !== i && "opacity-50",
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
