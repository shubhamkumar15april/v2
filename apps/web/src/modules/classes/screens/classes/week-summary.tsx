import React from "react";
import { CapacityBar } from "@/shared/ui/capacity-bar";
import { SummaryCard } from "@/shared/ui/summary-card";
import { SkeletonFigure } from "@/shared/ui/skeleton";
import { weekSummary } from "../../lib/class-schedule";
import type { ClassDisplayItem } from "./shared";

/** The week or month in four figures, from the classes the schedule already has. `null` while they load. */
export function WeekSummary({
  classes,
  partial,
  span,
}: {
  classes: ClassDisplayItem[] | null;
  partial: boolean;
  span: "week" | "month";
}) {
  const week = classes ? weekSummary(classes) : null;
  // A part of the schedule proves "at least this many", but never "at least none".
  const more = partial ? "+" : "";
  // The label above names what is counted, so the figure stays short enough for a phone.
  const count = (n: number) => (n === 0 && partial ? "—" : `${n}${more}`);
  return (
    <section
      aria-label={`This ${span} in figures`}
      aria-busy={!week}
      className="stat-strip grid-cols-2 @4xl:grid-cols-4"
    >
      <SummaryCard
        label="Sessions"
        value={week ? count(week.sessions) : <SkeletonFigure />}
        hint={partial ? "So far; more are below" : `In the ${span} shown`}
      />
      <SummaryCard
        label="Avg. occupancy"
        value={week ? week.occupancy === null ? "—" : `${week.occupancy}%` : <SkeletonFigure />}
        hint={
          week ? (
            <>
              <CapacityBar booked={week.booked} capacity={week.seats} tone="success" className="mt-1 mb-1.5" />
              {week.booked} of {week.seats} seats booked
            </>
          ) : undefined
        }
      />
      <SummaryCard
        label="On waitlists"
        value={week ? count(week.waiting) : <SkeletonFigure />}
        tone={week && week.waiting > 0 ? "warning" : "neutral"}
        hint="Members waiting for a place"
      />
      <SummaryCard
        label="Online / hybrid"
        value={week ? count(week.online) : <SkeletonFigure />}
        hint="Can be joined online"
      />
    </section>
  );
}
