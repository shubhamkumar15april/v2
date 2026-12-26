"use client";

import { useState } from "react";
import { useCustomization } from "@/shared/customization/preferences";
import { usePhoneLayout } from "@/shared/lib/use-phone-layout";
import { addDays, monthStart, monthWeeks, weekDays, weekStart } from "./class-week";

export type ScheduleMode = "month" | "week" | "agenda" | "day";

export interface ClassDates {
  today: string;
  /** The day everything follows: its week (or month) is on screen. */
  day: string;
  setDay: (day: string) => void;
  mode: ScheduleMode;
  setMode: (mode: ScheduleMode) => void;
  /** One week, or one month in the Month view. */
  span: "week" | "month";
  /** Every day to load classes for; a month is filled up to whole weeks. */
  days: string[];
  /** The week or month before (-1) or after (1). */
  step: (by: number) => void;
  isCurrent: boolean;
}

/** Which dates a Classes page shows. Only the schedule has a Month view; the other pages always show a week. */
export function useClassDates(today: string, view: string): ClassDates {
  const { prefs } = useCustomization();
  const phone = usePhoneLayout();
  // Null until someone chooses: today moves on at midnight, and the saved default view applies.
  const [chosenDay, setDay] = useState<string | null>(null);
  const [chosenMode, setMode] = useState<ScheduleMode | null>(null);
  const day = chosenDay ?? today;
  const mode = chosenMode ?? (phone || prefs.views.classes.defaultFilter === "agenda" ? "agenda" : "week");
  const span = view === "schedule" && mode === "month" ? "month" : "week";
  const first = (d: string) => (span === "month" ? monthStart(d) : weekStart(d));
  return {
    today,
    day,
    setDay,
    mode,
    setMode,
    span,
    days: span === "month" ? monthWeeks(day).flat() : weekDays(weekStart(day)),
    step: (by) => {
      const next = span === "month" ? monthStart(day, by) : addDays(weekStart(day), by * 7);
      setDay(next === first(today) ? today : next);
    },
    isCurrent: first(day) === first(today),
  };
}
