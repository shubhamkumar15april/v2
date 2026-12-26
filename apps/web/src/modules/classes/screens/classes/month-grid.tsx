"use client";

import React from "react";
import Link from "next/link";
import { formatDate, formatTime } from "@/shared/lib/format";
import { useBranchTimeZone } from "@/shared/lib/use-branch-time-zone";
import { cn } from "@/shared/lib/utils";
import { dayInZone } from "@/shared/lib/zoned-time";
import { classFormat, seatState } from "../../lib/class-schedule";
import { monthName, monthWeeks } from "../../lib/class-week";
import type { ClassDisplayItem } from "./shared";
import { FORMAT_COLOR, FULL_COLOR } from "./week-grid";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const SHOWN = 3;

/**
 * A month of classes: the first few of each day, and the day itself opens the Day view. In a narrow space a day shows
 * only how many classes it has.
 */
export function MonthGrid({
  classes,
  today,
  day,
  onOpenDay,
}: {
  classes: ClassDisplayItem[];
  today: string;
  /** Any day of the month shown. */
  day: string;
  onOpenDay: (day: string) => void;
}) {
  const timeZone = useBranchTimeZone();
  const byDay = new Map<string, ClassDisplayItem[]>();
  for (const cls of classes) {
    const on = dayInZone(new Date(cls.startsAt), timeZone);
    byDay.set(on, [...(byDay.get(on) ?? []), cls]);
  }
  return (
    <div className="glass-panel overflow-hidden rounded-2xl border border-[var(--color-border)]">
      <table className="w-full table-fixed border-collapse">
        <caption className="sr-only">Classes in {monthName(day)}</caption>
        <thead>
          <tr>
            {WEEKDAYS.map((name) => (
              <th
                key={name}
                scope="col"
                className="py-2.5 text-center text-xs font-medium text-[var(--color-text-secondary)] @4xl:text-sm"
              >
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {monthWeeks(day).map((week) => (
            <tr key={week[0]}>
              {week.map((iso) => {
                const ofDay = byDay.get(iso) ?? [];
                const inMonth = iso.slice(0, 7) === day.slice(0, 7);
                const count = `${ofDay.length} ${ofDay.length === 1 ? "class" : "classes"}`;
                return (
                  <td
                    key={iso}
                    className={cn(
                      "h-14 border-t border-l border-[var(--color-border)] p-1 align-top first:border-l-0 @4xl:h-32 @4xl:p-1.5",
                      !inMonth && "bg-[var(--color-bg-subtle)]/60",
                    )}
                  >
                    <button
                      type="button"
                      aria-label={`${formatDate(iso)}, ${count}`}
                      aria-current={iso === today ? "date" : undefined}
                      onClick={() => onOpenDay(iso)}
                      className="flex min-h-11 w-full flex-col items-center gap-1 rounded-lg hover:bg-[var(--color-bg-hover)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent-text)] @4xl:min-h-7 @4xl:flex-row @4xl:justify-between @4xl:px-1"
                    >
                      <span
                        className={cn(
                          "inline-flex h-6 min-w-6 items-center justify-center rounded-full text-sm tabular-nums",
                          iso === today
                            ? "bg-[var(--color-accent)] font-semibold text-[var(--color-accent-ink)]"
                            : inMonth
                              ? "text-[var(--color-text-primary)]"
                              : "text-[var(--color-text-secondary)]",
                        )}
                      >
                        {Number(iso.slice(8))}
                      </span>
                      {ofDay.length > 0 ? (
                        <span className="rounded-full bg-[var(--color-accent-soft)] px-1.5 text-[11px] leading-4 font-semibold text-[var(--color-accent-text)] tabular-nums @4xl:bg-transparent @4xl:font-medium @4xl:text-[var(--color-text-secondary)]">
                          {ofDay.length}
                          <span className="hidden @4xl:inline"> {ofDay.length === 1 ? "class" : "classes"}</span>
                        </span>
                      ) : null}
                    </button>
                    <ul className="mt-1 hidden space-y-0.5 @4xl:block">
                      {ofDay.slice(0, SHOWN).map((cls) => {
                        const state = seatState(cls);
                        return (
                          <li key={cls.id}>
                            <Link
                              href={`/classes/view?id=${encodeURIComponent(cls.id)}`}
                              title={`${cls.name}, ${cls.trainerName}, ${cls.bookedCount}/${cls.capacity} booked`}
                              className="flex min-w-0 items-center gap-1.5 rounded px-1 py-0.5 text-xs text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent-text)]"
                            >
                              <span
                                aria-hidden="true"
                                className={cn(
                                  "h-2 w-2 shrink-0 rounded-full",
                                  state === "full"
                                    ? FULL_COLOR
                                    : state === "cancelled"
                                      ? "bg-[var(--color-border-strong)]"
                                      : FORMAT_COLOR[classFormat(cls.deliveryMode)],
                                )}
                              />
                              <span className={cn("truncate", state === "cancelled" && "line-through")}>
                                <span className="text-[var(--color-text-secondary)] tabular-nums">
                                  {formatTime(cls.startsAt, timeZone)}
                                </span>{" "}
                                {cls.name}
                              </span>
                            </Link>
                          </li>
                        );
                      })}
                      {ofDay.length > SHOWN ? (
                        <li>
                          <button
                            type="button"
                            onClick={() => onOpenDay(iso)}
                            className="rounded px-1 text-xs font-medium text-[var(--color-accent-text)] hover:underline"
                          >
                            +{ofDay.length - SHOWN} more
                          </button>
                        </li>
                      ) : null}
                    </ul>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
