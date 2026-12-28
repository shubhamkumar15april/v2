import Link from "next/link";
import { CapacityBar } from "@/shared/ui/capacity-bar";
import { Card, CardTitle } from "@/shared/ui/card";
import { cn } from "@/shared/lib/utils";
import type { CommandCenterProps } from "./model";

/** This week's attendance against last week's, and how full today's classes are. */
export function ScheduleSection(props: CommandCenterProps) {
  const maxWeeklyAttendance = Math.max(1, ...props.weeklyAttendance.map((d) => Math.max(d.current, d.previous)));
  const showsHistory = props.showsAttendanceHistory !== false;
  return (
    <div className={cn("grid gap-6", showsHistory && "@4xl:grid-cols-3")}>
      {showsHistory ? (
        <Card className="space-y-4 @4xl:col-span-2">
          <div className="flex items-center justify-between">
            <div>
              <CardTitle>Weekly attendance</CardTitle>
              <p className="text-xs text-[var(--color-text-secondary)]">Check-ins this week against last week</p>
            </div>
            <div className="flex items-center gap-3 text-xs text-[var(--color-text-secondary)]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-[var(--color-chart)]" aria-hidden="true" />
                <span>This week</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-[var(--color-border-strong)]" aria-hidden="true" />
                <span>Last week</span>
              </span>
            </div>
          </div>

          <div
            className="relative grid grid-cols-7 items-end gap-2 pt-3"
            role="img"
            aria-label="Weekly attendance bar chart"
          >
            <div
              className="pointer-events-none absolute inset-x-0 top-7 bottom-6 flex flex-col justify-between"
              aria-hidden="true"
            >
              <div className="border-t border-dashed border-[var(--color-border)]/60" />
              <div className="border-t border-dashed border-[var(--color-border)]/60" />
              <div className="border-t border-dashed border-[var(--color-border)]/60" />
            </div>
            {props.weeklyAttendance.map((day) => {
              const curPct = Math.round((day.current / maxWeeklyAttendance) * 100);
              const prevPct = Math.round((day.previous / maxWeeklyAttendance) * 100);
              return (
                <div key={day.dayLabel} className="flex flex-col items-center gap-1.5">
                  <span className="tabular-nums text-[10px] font-semibold text-[var(--color-text-secondary)]">
                    {day.current}
                  </span>
                  <div className="flex h-32 w-full items-end justify-center gap-1 border-b border-[var(--color-border)] pb-0.5">
                    <div
                      title={`${day.dayLabel} previous: ${day.previous}`}
                      className="w-2.5 rounded-t bg-[var(--color-border-strong)]"
                      style={{
                        height: day.previous > 0 ? `${Math.max(8, prevPct)}%` : "2px",
                        opacity: day.previous > 0 ? 1 : 0.35,
                      }}
                    />
                    <div
                      title={`${day.dayLabel} current: ${day.current}`}
                      className="w-2.5 rounded-t bg-[var(--color-chart)]"
                      style={{
                        height: day.current > 0 ? `${Math.max(8, curPct)}%` : "2px",
                        opacity: day.current > 0 ? 1 : 0.35,
                      }}
                    />
                  </div>
                  <span className="text-xs font-medium text-[var(--color-text-secondary)]">{day.dayLabel}</span>
                </div>
              );
            })}
          </div>
        </Card>
      ) : null}

      <Card>
        <div className="flex items-center justify-between gap-2">
          <CardTitle>Today&apos;s occupancy</CardTitle>
          <Link href="/classes" className="text-sm font-medium text-[var(--color-accent-text)] hover:underline">
            View all
          </Link>
        </div>
        {props.todaySchedule.length === 0 ? (
          <p className="mt-3 rounded-xl border border-dashed border-[var(--color-border)] p-5 text-center text-sm text-[var(--color-text-secondary)]">
            No classes scheduled yet.{" "}
            <Link href="/classes/new" className="font-semibold text-[var(--color-accent-text)] hover:underline">
              Create a class
            </Link>
          </p>
        ) : (
          <ul
            className={showsHistory ? "mt-2 space-y-1" : "mt-2 grid gap-x-8 gap-y-1 @2xl:grid-cols-2 @4xl:grid-cols-3"}
          >
            {props.todaySchedule.map((cls) => (
              <li key={cls.id}>
                <Link
                  href={`/classes/view?id=${cls.id}`}
                  className="-mx-2 block rounded-lg px-2 py-1.5 hover:bg-[var(--color-bg-subtle)]"
                >
                  <p className="text-sm text-[var(--color-text-primary)]">
                    {cls.name}{" "}
                    <span className="text-[var(--color-text-secondary)] tabular-nums">
                      · {cls.bookedCount}/{cls.capacity}
                    </span>
                    {cls.bookedCount >= cls.capacity ? (
                      <span className="font-medium text-[var(--color-warning-text)]"> Full</span>
                    ) : null}
                  </p>
                  <p className="text-xs text-[var(--color-text-secondary)]">
                    {cls.timeLabel} · {cls.trainerName ?? "Trainer unassigned"}
                  </p>
                  <CapacityBar booked={cls.bookedCount} capacity={cls.capacity} className="mt-1.5" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
