"use client";

import React from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { ROLE_GROUPS, type AppRole } from "@/shared/auth/route-access";
import { PageHeader } from "@/shared/layout/page-header";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import { formatDate } from "@/shared/lib/format";
import { CLASSES_MENU, SecondaryLayout, useNavAudience } from "@/shared/navigation";
import { Button } from "@/shared/ui/button";
import { CalendarButton } from "../../components/calendar-button";
import { monthName } from "../../lib/class-week";
import type { ClassDates, ScheduleMode } from "../../lib/use-class-dates";

/** The pages of Classes that share its address: `/classes` and its `?tab=` values. */
export type ClassesTab = "schedule" | "assignments" | "bookings" | "on-demand";
/** The ones that show dated classes. */
export type ClassesView = Exclude<ClassesTab, "on-demand">;

const TITLES: Record<ClassesTab, { title: string; subtitle: string }> = {
  schedule: { title: "Classes", subtitle: "Class calendar, room capacity and waitlists." },
  assignments: { title: "Assignments", subtitle: "Who teaches each class, and members to add, week by week." },
  bookings: { title: "Bookings & waitlists", subtitle: "Seats taken, places left and who is waiting, week by week." },
  "on-demand": { title: "On-demand classes", subtitle: "Recorded classes members can watch any time." },
};

/** Title, actions and the Classes menu around one of its pages. */
export function ClassesFrame({
  tab,
  onModeChange,
  children,
}: {
  tab: ClassesTab;
  /** Schedule only: applies the default view picked in "Customize". */
  onModeChange?: (mode: ScheduleMode) => void;
  children: React.ReactNode;
}) {
  const { role } = useNavAudience();
  const isDesk = (ROLE_GROUPS.desk as readonly AppRole[]).includes(role as AppRole);
  return (
    <div className="space-y-6">
      <PageHeader
        title={TITLES[tab].title}
        subtitle={TITLES[tab].subtitle}
        breadcrumbs={
          tab === "schedule" ? undefined : [{ label: "Classes", href: "/classes" }, { label: TITLES[tab].title }]
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {tab === "schedule" ? (
              <ViewCustomizer
                sectionKey="classes"
                title="Classes"
                columns={[
                  { id: "trainer", label: "Trainer" },
                  { id: "delivery", label: "Delivery mode" },
                  { id: "location", label: "Studio location" },
                  { id: "capacity", label: "Booked / capacity" },
                ]}
                filterOptions={[
                  { value: "week", label: "Week calendar view" },
                  { value: "agenda", label: "Agenda cards view" },
                ]}
                pageSizes={[]}
                onApplyFilter={(filter) => onModeChange?.(filter === "agenda" ? "agenda" : "week")}
              />
            ) : null}
            {isDesk && tab !== "on-demand" ? (
              <Button asChild>
                <Link href="/classes/new">
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>Schedule class</span>
                </Link>
              </Button>
            ) : null}
          </div>
        }
      />
      <SecondaryLayout menu={CLASSES_MENU} basePath="/classes" tab={tab === "schedule" ? null : tab}>
        {children}
      </SecondaryLayout>
    </div>
  );
}

const stepClass =
  "inline-flex h-9 w-9 items-center justify-center rounded-md text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]";

/** Which week or month is shown: a step back or on, today's, or any date from the calendar. `children` sit at the right. */
export function DateBar({ dates, children }: { dates: ClassDates; children?: React.ReactNode }) {
  const { span, day, days } = dates;
  const label = span === "month" ? monthName(day) : `${formatDate(days[0])} – ${formatDate(days[6])}`;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex items-center rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-0.5 text-sm">
          <button type="button" aria-label={`Previous ${span}`} onClick={() => dates.step(-1)} className={stepClass}>
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-pressed={dates.isCurrent}
            onClick={() => dates.setDay(dates.today)}
            className="h-9 rounded-md px-3 font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
          >
            This {span}
          </button>
          <button type="button" aria-label={`Next ${span}`} onClick={() => dates.step(1)} className={stepClass}>
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <CalendarButton
          label={label}
          day={day}
          today={dates.today}
          highlightWeek={span === "week" && dates.mode !== "day"}
          onChange={dates.setDay}
        />
        <span aria-live="polite" className="sr-only">
          {label}
        </span>
      </div>
      {children}
    </div>
  );
}
