import React from "react";
import { CapacityBar } from "@/shared/ui/capacity-bar";
import { SummaryCard } from "@/shared/ui/summary-card";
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
  const more = partial ? "+" : "";
  const count = (n: number, one: string, many: string) => `${n}${more} ${n === 1 && !more ? one : many}`;
  return (
    <section
      aria-label={`This ${span} in figures`}
      aria-busy={!week}
      className="grid grid-cols-2 gap-3 @4xl:grid-cols-4 @4xl:gap-4"
    >
      <SummaryCard
        label="Sessions"
        value={week ? count(week.sessions, "session", "sessions") : "…"}
        hint={partial ? "Load more classes to count them all" : `In the ${span} shown`}
      />
      <SummaryCard
        label="Avg. occupancy"
        value={week ? (week.occupancy === null ? "—" : `${week.occupancy}%`) : "…"}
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
        value={week ? count(week.waiting, "member", "members") : "…"}
        tone={week && week.waiting > 0 ? "warning" : "neutral"}
        hint="Waiting for a place"
      />
      <SummaryCard
        label="Online / hybrid"
        value={week ? count(week.online, "session", "sessions") : "…"}
        hint="Can be joined online"
      />
    </section>
  );
}
