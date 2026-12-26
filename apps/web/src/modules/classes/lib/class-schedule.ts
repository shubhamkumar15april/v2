import { dayInZone } from "@/shared/lib/zoned-time";
import { normalizeDeliveryMode } from "./class-delivery";

export type ClassFormat = "in_person" | "online" | "hybrid";
export type FormatFilter = "all" | ClassFormat;

/** What the schedule needs to know about a class to place, count and colour it. */
export interface ScheduledClass {
  startsAt: string;
  capacity: number;
  status: string;
  deliveryMode: string;
  bookedCount: number;
  waitlistCount: number;
}

/** Google Meet and Zoom are both "online"; hybrid is its own format. */
export function classFormat(deliveryMode: string): ClassFormat {
  const mode = normalizeDeliveryMode(deliveryMode);
  return mode === "in_person" || mode === "hybrid" ? mode : "online";
}

/** Nearly full: four in five seats taken, and still room. */
const FILLING_AT = 0.8;

export type SeatState = "cancelled" | "full" | "filling" | "open";

export function seatState(cls: ScheduledClass): SeatState {
  if (cls.status === "cancelled") return "cancelled";
  if (cls.waitlistCount > 0 || cls.bookedCount >= cls.capacity) return "full";
  return cls.bookedCount >= cls.capacity * FILLING_AT ? "filling" : "open";
}

/** The figures above the schedule. Cancelled classes are not sessions. */
export function weekSummary(classes: readonly ScheduledClass[]) {
  const sessions = classes.filter((c) => c.status !== "cancelled");
  const seats = sessions.reduce((sum, c) => sum + c.capacity, 0);
  const booked = sessions.reduce((sum, c) => sum + c.bookedCount, 0);
  return {
    sessions: sessions.length,
    seats,
    booked,
    occupancy: seats > 0 ? Math.round((booked / seats) * 100) : null,
    waiting: sessions.reduce((sum, c) => sum + c.waitlistCount, 0),
    online: sessions.filter((c) => classFormat(c.deliveryMode) !== "in_person").length,
  };
}

/** The start hour of a class in the branch's time zone, such as 7 or 18. */
export function startHour(startsAt: string, timeZone: string | undefined): number {
  const hour = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone }).format(
    new Date(startsAt),
  );
  return Number(hour);
}

/** Classes by day, and the hours any of them starts at: the rows of the week grid, so empty hours take no room. */
export function weekGrid<T extends ScheduledClass>(
  classes: readonly T[],
  days: readonly string[],
  timeZone: string | undefined,
) {
  const placed = classes.map((cls) => ({
    cls,
    day: dayInZone(new Date(cls.startsAt), timeZone),
    hour: startHour(cls.startsAt, timeZone),
  }));
  const hours = [...new Set(placed.map((p) => p.hour))].sort((a, b) => a - b);
  return {
    hours,
    days: days.map((day) => ({
      day,
      cells: hours.map((hour) => placed.filter((p) => p.day === day && p.hour === hour).map((p) => p.cls)),
    })),
  };
}
