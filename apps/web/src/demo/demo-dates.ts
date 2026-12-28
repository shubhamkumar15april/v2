import { day } from "./demo-answer-parts";
import { createInitialDemoState } from "./demo-fixtures";
import type { DemoState } from "./types";

const DATE = /^(\d{4}-\d{2}-\d{2})(T.*)?$/;

/** The sample records as if they were kept up to `today`: every date in them moves by the same number of days. */
export function shiftDemoDates(state: DemoState, today: string): DemoState {
  const days = Math.round((Date.parse(today) - Date.parse(state.todayGymDay)) / 86_400_000);
  if (!days) return state;
  const move = (value: unknown): unknown => {
    if (typeof value === "string") {
      const match = DATE.exec(value);
      if (!match) return value;
      const date = new Date(`${match[1]}T00:00:00Z`);
      date.setUTCDate(date.getUTCDate() + days);
      return date.toISOString().slice(0, 10) + (match[2] ?? "");
    }
    if (Array.isArray(value)) return value.map(move);
    if (value && typeof value === "object")
      return Object.fromEntries(
        // A birthday is not part of the gym's calendar.
        Object.entries(value).map(([key, inner]) => [key, key === "dateOfBirth" ? inner : move(inner)]),
      );
    return value;
  };
  return move(state) as DemoState;
}

/** The demo as it starts today, so its lists, reports and charts all speak of the same days. */
export const freshDemoState = (): DemoState => shiftDemoDates(createInitialDemoState(), day());
