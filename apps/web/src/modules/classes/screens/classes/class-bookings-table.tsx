"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Card } from "@/shared/ui/card";
import { StatusBadge, type ForgeStatusTone } from "@/shared/ui/status-badge";
import { SummaryCard } from "@/shared/ui/summary-card";
import { formatDate, formatTime } from "@/shared/lib/format";
import { useBranchTimeZone } from "@/shared/lib/use-branch-time-zone";
import { seatState, type SeatState } from "../../lib/class-week";
import type { ClassDisplayItem } from "./shared";
import { TableRegion } from "@/shared/ui/table-region";
import { NoMatches } from "@/shared/ui/empty-state";
import { CalendarDays } from "lucide-react";
import { FilterBar, FilterSelect } from "@/shared/ui/filter-bar";

const FILTERS = [
  { id: "all", label: "All classes" },
  { id: "waitlist", label: "With a waitlist" },
  { id: "full", label: "Full" },
  { id: "open", label: "With places left" },
] as const;
type Filter = (typeof FILTERS)[number]["id"];

const STATE: Record<SeatState, { label: string; tone: ForgeStatusTone }> = {
  open: { label: "Open", tone: "active" },
  full: { label: "Full", tone: "warning" },
  ended: { label: "Ended", tone: "neutral" },
  cancelled: { label: "Cancelled", tone: "danger" },
};

/** Bookings & waitlists: the week's classes with seats taken, places left and who waits. A class opens its bookings. */
export function ClassBookingsTable({ classes, now: givenNow }: { classes: ClassDisplayItem[]; now?: number }) {
  const timeZone = useBranchTimeZone();
  const [filter, setFilter] = useState<Filter>("all");
  const [openedAt] = useState(() => Date.now());
  const now = givenNow ?? openedAt;

  const rows = classes.map((cls) => ({ cls, state: seatState(cls, now) }));
  const held = rows.filter((row) => row.state !== "cancelled");
  const sum = (pick: (cls: ClassDisplayItem) => number) => held.reduce((total, row) => total + pick(row.cls), 0);
  const shown = rows.filter(({ cls, state }) => {
    if (filter === "waitlist") return state !== "cancelled" && cls.waitlistCount > 0;
    return filter === "all" || state === filter;
  });

  return (
    <div className="space-y-4">
      <div className="stat-strip grid-cols-2 @3xl:grid-cols-4">
        <SummaryCard label="Classes" value={held.length} />
        <SummaryCard
          label="Seats booked"
          value={sum((c) => c.bookedCount)}
          hint={`of ${sum((c) => c.capacity)} in total`}
        />
        <SummaryCard label="Full classes" value={rows.filter((row) => row.state === "full").length} />
        <SummaryCard label="On waitlists" value={sum((c) => c.waitlistCount)} />
      </div>

      <FilterBar>
        <FilterSelect label="Show" value={filter} neutral="all" onChange={(value) => setFilter(value as Filter)}>
          {FILTERS.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </FilterSelect>
      </FilterBar>

      {shown.length === 0 ? (
        <Card>
          <NoMatches
            what="classes"
            empty="No classes this week"
            active={filter !== "all"}
            onClear={() => setFilter("all")}
            icon={CalendarDays}
          />
        </Card>
      ) : (
        <TableRegion label="Class bookings" className="glass-panel rounded-2xl border border-[var(--color-border)]">
          <table className="data-table data-table-flush rounds-top">
            <caption className="sr-only">Bookings and waitlists by class</caption>
            <thead>
              <tr>
                <th scope="col">Class</th>
                <th scope="col" className="hidden @3xl:table-cell">
                  Trainer
                </th>
                <th scope="col">Booked</th>
                <th scope="col" className="hidden @xl:table-cell">
                  Places left
                </th>
                <th scope="col">Waitlist</th>
                <th scope="col" className="hidden @xl:table-cell">
                  Status
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map(({ cls, state }) => (
                <tr key={cls.id}>
                  <td>
                    <Link
                      href={`/classes/view?id=${encodeURIComponent(cls.id)}`}
                      className="font-semibold text-[var(--color-accent-text)] hover:underline"
                    >
                      {cls.name}
                    </Link>
                    <p className="text-xs text-[var(--color-text-secondary)] tabular-nums">
                      {formatDate(cls.startsAt, timeZone)} · {formatTime(cls.startsAt, timeZone)}
                    </p>
                    <p className="text-xs text-[var(--color-text-secondary)] @xl:hidden">{STATE[state].label}</p>
                  </td>
                  <td className="hidden @3xl:table-cell">{cls.trainerName}</td>
                  <td className="tabular-nums">
                    {cls.bookedCount}/{cls.capacity}
                  </td>
                  <td className="hidden tabular-nums @xl:table-cell">
                    {state === "open" ? cls.capacity - cls.bookedCount : state === "full" ? 0 : "—"}
                  </td>
                  <td className="tabular-nums">{cls.waitlistCount}</td>
                  <td className="hidden @xl:table-cell">
                    <StatusBadge tone={STATE[state].tone} label={STATE[state].label} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableRegion>
      )}
    </div>
  );
}
