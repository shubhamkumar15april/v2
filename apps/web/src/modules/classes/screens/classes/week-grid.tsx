"use client";

import React from "react";
import Link from "next/link";
import { useCustomization } from "@/shared/customization/preferences";
import { formatTime } from "@/shared/lib/format";
import { useBranchTimeZone } from "@/shared/lib/use-branch-time-zone";
import { cn } from "@/shared/lib/utils";
import { weekDays } from "../../lib/class-week";
import { getDeliveryLabel, normalizeDeliveryMode } from "../../lib/class-delivery";
import { classFormat, seatState, weekGrid, type ClassFormat } from "../../lib/class-schedule";
import type { ClassDisplayItem } from "./shared";

const WEEKDAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export const FORMAT_COLOR: Record<ClassFormat, string> = {
  in_person: "bg-[var(--color-success)]",
  online: "bg-[var(--color-chart)]",
  hybrid: "bg-teal-600 dark:bg-teal-400",
};
export const FULL_COLOR = "bg-[var(--color-danger)]";

/** The pill beside a class's seats: cancelled, full (and how many wait) or nearly full. */
export function SeatPill({ cls }: { cls: ClassDisplayItem }) {
  const state = seatState(cls);
  if (state === "open") return null;
  const waiting = cls.waitlistCount > 0 ? `${cls.waitlistCount} waiting` : null;
  const full = cls.bookedCount >= cls.capacity;
  const label =
    state === "cancelled"
      ? "Cancelled"
      : state === "filling"
        ? "Filling"
        : [full ? "Full" : null, waiting].filter(Boolean).join(" · ");
  return (
    <span
      className={cn(
        "inline-flex rounded px-1.5 text-[10px] leading-4 font-semibold whitespace-nowrap",
        state === "full"
          ? "bg-[var(--color-danger-solid)] text-[var(--color-danger-ink)]"
          : state === "filling"
            ? "bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]"
            : "bg-[var(--color-bg-hover)] text-[var(--color-text-secondary)]",
      )}
    >
      {label}
    </span>
  );
}

function ClassCard({ cls, timeZone }: { cls: ClassDisplayItem; timeZone: string | undefined }) {
  const { prefs } = useCustomization();
  const { hiddenColumns, density } = prefs.views.classes;
  const shown = (column: string) => !hiddenColumns.includes(column);
  const state = seatState(cls);
  const place = [
    shown("trainer") ? cls.trainerName : null,
    shown("location") ? cls.location : null,
    shown("delivery") && normalizeDeliveryMode(cls.deliveryMode) !== "in_person"
      ? getDeliveryLabel(cls.deliveryMode)
      : null,
  ].filter(Boolean);
  return (
    <Link
      href={`/classes/view?id=${cls.id}`}
      className={cn(
        "relative block overflow-hidden rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] pl-3 text-left shadow-sm transition-colors hover:border-[var(--color-border-strong)] hover:bg-[var(--color-bg-subtle)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent-text)]",
        density === "compact" ? "py-1 pr-1.5" : "py-2 pr-2",
        state === "cancelled" && "opacity-75",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "absolute inset-y-0 left-0 w-1",
          state === "full"
            ? FULL_COLOR
            : state === "cancelled"
              ? "bg-[var(--color-border-strong)]"
              : FORMAT_COLOR[classFormat(cls.deliveryMode)],
        )}
      />
      <p className="text-[13px] leading-4.5 font-semibold text-[var(--color-text-primary)]">{cls.name}</p>
      <p className="mt-0.5 text-[11px] leading-4 text-[var(--color-text-secondary)]">
        {[formatTime(cls.startsAt, timeZone), ...place].join(" · ")}
      </p>
      {shown("capacity") || state !== "open" ? (
        <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] leading-4 text-[var(--color-text-secondary)] tabular-nums">
          {shown("capacity") ? (
            <span>
              {cls.bookedCount}/{cls.capacity}
              <span className="sr-only"> booked</span>
            </span>
          ) : null}
          <SeatPill cls={cls} />
        </p>
      ) : null}
    </Link>
  );
}

/**
 * Seven days across, one row for each hour a class starts at. In a narrow space the same days stack, so the reading
 * order is always day by day.
 */
export function WeekGrid({ classes, today, monday }: { classes: ClassDisplayItem[]; today: string; monday: string }) {
  const timeZone = useBranchTimeZone();
  const { hours, days } = weekGrid(classes, weekDays(monday), timeZone);
  return (
    <div className="glass-panel overflow-hidden rounded-2xl border border-[var(--color-border)]">
      <div
        className="@4xl:grid @4xl:grid-cols-[3.75rem_repeat(7,minmax(0,1fr))]"
        style={{ gridTemplateRows: `auto repeat(${hours.length}, minmax(5.5rem, auto))` }}
      >
        {hours.map((hour, row) => (
          <p
            key={hour}
            aria-hidden="true"
            style={{ gridColumn: 1, gridRow: row + 2 }}
            className="hidden border-t border-[var(--color-border)] pt-2 pr-2 text-right text-xs text-[var(--color-text-secondary)] tabular-nums @4xl:block"
          >
            {String(hour).padStart(2, "0")}:00
          </p>
        ))}
        {days.map(({ day, cells }, idx) => {
          const isToday = day === today;
          return (
            <div key={day} className="border-b border-[var(--color-border)] px-4 py-3 last:border-b-0 @4xl:contents">
              <p
                style={{ gridColumn: idx + 2, gridRow: 1 }}
                aria-current={isToday ? "date" : undefined}
                className={cn(
                  "flex items-center gap-1.5 pb-2 text-sm font-medium text-[var(--color-text-primary)] @4xl:justify-center @4xl:border-l @4xl:border-[var(--color-border)] @4xl:py-3",
                  isToday && "@4xl:bg-[var(--color-bg-subtle)]/60",
                )}
              >
                {WEEKDAY_NAMES[idx]}
                <span
                  className={cn(
                    "inline-flex h-6 min-w-6 items-center justify-center rounded-full tabular-nums",
                    isToday && "bg-[var(--color-accent)] text-xs font-semibold text-[var(--color-accent-ink)]",
                  )}
                >
                  {Number(day.slice(8))}
                </span>
              </p>
              {cells.map((cell, row) => (
                <div
                  key={hours[row]}
                  style={{ gridColumn: idx + 2, gridRow: row + 2 }}
                  className={cn(
                    "space-y-1.5 @4xl:border-t @4xl:border-l @4xl:border-[var(--color-border)] @4xl:p-1.5",
                    cell.length > 0 ? "mb-1.5 @4xl:mb-0" : "hidden @4xl:block",
                    isToday && "@4xl:bg-[var(--color-bg-subtle)]/60",
                  )}
                >
                  {cell.map((cls) => (
                    <ClassCard key={cls.id} cls={cls} timeZone={timeZone} />
                  ))}
                </div>
              ))}
              {cells.every((cell) => cell.length === 0) ? (
                <p className="text-xs text-[var(--color-text-secondary)] @4xl:hidden">No classes</p>
              ) : null}
            </div>
          );
        })}
      </div>
      <ul
        aria-label="Colours"
        className="flex flex-wrap gap-x-5 gap-y-1 border-t border-[var(--color-border)] bg-[var(--color-bg-subtle)]/50 px-5 py-3 text-xs text-[var(--color-text-secondary)]"
      >
        {[
          { label: "In-person", color: FORMAT_COLOR.in_person },
          { label: "Online (Zoom / Meet)", color: FORMAT_COLOR.online },
          { label: "Hybrid", color: FORMAT_COLOR.hybrid },
          { label: "Full / waitlist", color: FULL_COLOR },
        ].map((entry) => (
          <li key={entry.label} className="flex items-center gap-1.5">
            <span aria-hidden="true" className={cn("h-2 w-2 rounded-full", entry.color)} />
            {entry.label}
          </li>
        ))}
      </ul>
    </div>
  );
}
