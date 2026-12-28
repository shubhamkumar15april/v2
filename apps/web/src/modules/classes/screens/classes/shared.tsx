"use client";

import React, { useState } from "react";
import Link from "next/link";
import { ExternalLink, CalendarDays } from "lucide-react";
import { Card } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { useCustomization } from "@/shared/customization/preferences";
import { getDeliveryBadgeTone, getDeliveryLabel, getJoinButtonLabel } from "../../lib/class-delivery";
import { classFormat, type FormatFilter } from "../../lib/class-schedule";
import { formatDate, formatTime } from "@/shared/lib/format";
import { SegmentedControl } from "@/shared/ui/segmented-control";
import { useBranchTimeZone } from "@/shared/lib/use-branch-time-zone";
import { dayInZone } from "@/shared/lib/zoned-time";
import { weekStart } from "../../lib/class-week";
import type { ClassDates } from "../../lib/use-class-dates";
import { ClassAssignments, type ClassAssignmentsProps } from "./class-assignments";
import { ClassBookingsTable } from "./class-bookings-table";
import { DateBar, type ClassesView } from "./classes-frame";
import { MonthGrid } from "./month-grid";
import { WeekGrid } from "./week-grid";
import { WeekSummary } from "./week-summary";
import { EmptyState } from "@/shared/ui/empty-state";

export interface ClassDisplayItem {
  id: string;
  name: string;
  trainerId: string | null;
  trainerName: string;
  /** Sent back with a change, so nobody else's change is overwritten. */
  version: number;
  startsAt: string;
  endsAt: string;
  capacity: number;
  status: string;
  deliveryMode: string;
  meetingUrl: string | null;
  location: string | null;
  bookedCount: number;
  waitlistCount: number;
}

const MODES = [
  { value: "month", label: "Month" },
  { value: "week", label: "Week" },
  { value: "agenda", label: "Agenda" },
  { value: "day", label: "Day" },
] as const;

const FORMATS = [
  { value: "all", label: "All" },
  { value: "in_person", label: "In-person" },
  { value: "online", label: "Online" },
  { value: "hybrid", label: "Hybrid" },
] as const;

/**
 * The date control with what belongs under it: the schedule, assignments, or bookings and waitlists. The dates stay in
 * reach while their classes load, so `children` decides when the content shows.
 */
export function DatedClasses({
  view,
  dates,
  now,
  loaded,
  partial = false,
  assignments,
  children,
}: {
  view: ClassesView;
  dates: ClassDates;
  /** The moment to judge "ended" by; the demo lives on its own fixed day. */
  now?: number;
  /** The classes the figures are counted from; null while they load. */
  loaded: ClassDisplayItem[] | null;
  /** More of the period is still to be loaded, so the figures are a minimum. */
  partial?: boolean;
  /** What the Assignments page needs besides the classes. */
  assignments: Omit<ClassAssignmentsProps, "classes" | "now">;
  children: (show: (classes: ClassDisplayItem[]) => React.ReactNode) => React.ReactNode;
}) {
  const { today, day, mode, span } = dates;
  const timeZone = useBranchTimeZone();
  const [format, setFormat] = useState<FormatFilter>("all");
  const show = (classes: ClassDisplayItem[]) => {
    if (classes.length === 0 && span === "week") {
      return (
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">No classes this week.</p>
        </Card>
      );
    }
    if (view === "assignments") return <ClassAssignments classes={classes} now={now} {...assignments} />;
    if (view === "bookings") return <ClassBookingsTable classes={classes} now={now} />;
    const matching = format === "all" ? classes : classes.filter((c) => classFormat(c.deliveryMode) === format);
    if (mode === "month") {
      return (
        <MonthGrid
          classes={matching}
          today={today}
          day={day}
          onOpenDay={(next) => {
            dates.setDay(next);
            dates.setMode("day");
          }}
        />
      );
    }
    if (matching.length === 0) {
      return (
        <Card>
          <EmptyState icon={CalendarDays} title="No classes of this format this week" />
        </Card>
      );
    }
    if (mode === "week") return <WeekGrid classes={matching} today={today} monday={weekStart(day)} />;
    if (mode === "day") return <DayOfClasses classes={matching} dates={dates} />;
    return <AgendaCards classes={matching} />;
  };
  // A month is filled up to whole weeks; its figures count the month alone.
  const counted =
    span === "month"
      ? (loaded?.filter((c) => dayInZone(new Date(c.startsAt), timeZone).startsWith(day.slice(0, 7))) ?? null)
      : loaded;
  return (
    <div className="space-y-4">
      {view === "schedule" ? <WeekSummary classes={counted} partial={partial} span={span} /> : null}
      <DateBar dates={dates}>
        {view === "schedule" ? (
          <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3">
            <SegmentedControl label="Class format" value={format} options={FORMATS} onChange={setFormat} solid />
            <SegmentedControl label="Schedule view" value={mode} options={MODES} onChange={dates.setMode} />
          </div>
        ) : null}
      </DateBar>
      {children(show)}
    </div>
  );
}

/** One day of the week shown. */
function DayOfClasses({ classes, dates }: { classes: ClassDisplayItem[]; dates: ClassDates }) {
  const timeZone = useBranchTimeZone();
  const ofDay = classes.filter((c) => dayInZone(new Date(c.startsAt), timeZone) === dates.day);
  return (
    <div className="space-y-4">
      <SegmentedControl
        label="Day"
        value={dates.day}
        onChange={dates.setDay}
        options={dates.days.map((iso) => ({
          value: iso,
          label: new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", {
            weekday: "short",
            day: "numeric",
            timeZone: "UTC",
          }),
        }))}
      />
      {ofDay.length > 0 ? (
        <AgendaCards classes={ofDay} />
      ) : (
        <Card>
          <EmptyState icon={CalendarDays} title="No classes on this day" />
        </Card>
      )}
    </div>
  );
}

function AgendaCards({ classes }: { classes: ClassDisplayItem[] }) {
  const { prefs } = useCustomization();
  const clsView = prefs.views.classes;
  const timeZone = useBranchTimeZone();

  return (
    <>
      {
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,22rem),1fr))] gap-4">
          {classes.map((cls) => (
            <Card key={cls.id} className={clsView.density === "compact" ? "space-y-2 p-4" : "space-y-3"}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <Link
                    href={`/classes/view?id=${cls.id}`}
                    className="text-base font-semibold text-[var(--color-accent-text)] hover:underline"
                  >
                    {cls.name}
                  </Link>
                  {!clsView.hiddenColumns.includes("trainer") ||
                  (cls.location && !clsView.hiddenColumns.includes("location")) ? (
                    <p className="text-xs text-[var(--color-text-secondary)]">
                      {!clsView.hiddenColumns.includes("trainer")
                        ? cls.trainerName === "Unassigned"
                          ? "No trainer yet"
                          : cls.trainerName
                        : ""}
                      {!clsView.hiddenColumns.includes("trainer") &&
                      cls.location &&
                      !clsView.hiddenColumns.includes("location")
                        ? " · "
                        : ""}
                      {cls.location && !clsView.hiddenColumns.includes("location") ? cls.location : ""}
                    </p>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {!clsView.hiddenColumns.includes("delivery") ? (
                    <StatusBadge
                      tone={getDeliveryBadgeTone(cls.deliveryMode)}
                      label={getDeliveryLabel(cls.deliveryMode)}
                    />
                  ) : null}
                  <StatusBadge
                    tone={cls.status === "cancelled" ? "danger" : "scheduled"}
                    label={cls.status === "cancelled" ? "Cancelled" : "Scheduled"}
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border)] pt-2 text-xs text-[var(--color-text-secondary)]">
                <span className="tabular-nums">
                  {formatDate(cls.startsAt, timeZone)} · {formatTime(cls.startsAt, timeZone)}–
                  {formatTime(cls.endsAt, timeZone)}
                </span>
                <div className="flex flex-wrap items-center gap-3">
                  {!clsView.hiddenColumns.includes("capacity") ? (
                    <span className="tabular-nums font-medium text-[var(--color-text-primary)]">
                      Booked {cls.bookedCount}/{cls.capacity} · Waitlist {cls.waitlistCount}
                    </span>
                  ) : null}
                  {cls.status === "scheduled" && cls.meetingUrl ? (
                    <Button asChild size="sm" variant="secondary">
                      <a href={cls.meetingUrl} target="_blank" rel="noopener noreferrer">
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{getJoinButtonLabel(cls.deliveryMode)}</span>
                      </a>
                    </Button>
                  ) : null}
                </div>
              </div>
            </Card>
          ))}
        </div>
      }
    </>
  );
}
