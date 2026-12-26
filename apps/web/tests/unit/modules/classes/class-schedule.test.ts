import { describe, expect, it } from "vitest";
import { classFormat, seatState, weekGrid, weekSummary } from "@/modules/classes/lib/class-schedule";

const cls = (over: Partial<Parameters<typeof seatState>[0]> = {}) => ({
  startsAt: "2026-12-07T01:30:00.000Z",
  capacity: 10,
  status: "scheduled",
  deliveryMode: "in_person",
  bookedCount: 0,
  waitlistCount: 0,
  ...over,
});

describe("class schedule", () => {
  it("groups Meet and Zoom as online", () => {
    expect(["in_person", "google_meet", "zoom", "hybrid"].map(classFormat)).toEqual([
      "in_person",
      "online",
      "online",
      "hybrid",
    ]);
  });

  it("names how full a class is", () => {
    expect(seatState(cls({ bookedCount: 7 }))).toBe("open");
    expect(seatState(cls({ bookedCount: 8 }))).toBe("filling");
    expect(seatState(cls({ bookedCount: 10 }))).toBe("full");
    expect(seatState(cls({ waitlistCount: 1 }))).toBe("full");
    expect(seatState(cls({ status: "cancelled", bookedCount: 10 }))).toBe("cancelled");
  });

  it("leaves cancelled classes out of the week's figures, and has no occupancy without seats", () => {
    const week = [cls({ bookedCount: 5, waitlistCount: 2 }), cls({ status: "cancelled", bookedCount: 9 })];
    expect(weekSummary(week)).toEqual({ sessions: 1, seats: 10, booked: 5, occupancy: 50, waiting: 2, online: 0 });
    expect(weekSummary([]).occupancy).toBeNull();
  });

  it("places classes by the branch's day and hour, with rows only for hours in use", () => {
    const late = cls({ startsAt: "2026-12-07T20:00:00.000Z" });
    const grid = weekGrid([late, cls()], ["2026-12-07", "2026-12-08"], "Asia/Kolkata");
    expect(grid.hours).toEqual([1, 7]);
    expect(grid.days[0]!.cells.map((cell) => cell.length)).toEqual([0, 1]);
    expect(grid.days[1]!.cells.map((cell) => cell.length)).toEqual([1, 0]);
  });
});
