import { describe, expect, it } from "vitest";
import { addDays, monthStart, monthWeeks, seatState, weekDays, weekStart } from "@/modules/classes/lib/class-week";

describe("class week", () => {
  it("starts on Monday, also from a Sunday and across a year", () => {
    expect(weekStart("2026-11-30")).toBe("2026-11-30");
    expect(weekStart("2026-12-06")).toBe("2026-11-30");
    expect(weekStart("2026-12-06", 1)).toBe("2026-12-07");
    expect(weekStart("2027-01-01")).toBe("2026-12-28");
    expect(weekDays("2026-12-28")).toEqual([
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
      "2027-01-03",
    ]);
  });

  it("fills a month up to whole weeks", () => {
    const weeks = monthWeeks("2026-12-25");
    expect(weeks).toHaveLength(5);
    expect([weeks[0]![0], weeks.at(-1)![6]]).toEqual(["2026-11-30", "2027-01-03"]);
    // February 2027 starts on a Monday and has exactly four weeks.
    expect(monthWeeks("2027-02-14")).toHaveLength(4);
    expect(monthStart("2026-12-31", 1)).toBe("2027-01-01");
    expect(monthStart("2027-01-31", -1)).toBe("2026-12-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  });

  it("says whether someone can still get a place", () => {
    const cls = { status: "scheduled", endsAt: "2026-12-01T10:00:00Z", capacity: 2, bookedCount: 1 };
    const before = Date.parse("2026-12-01T08:00:00Z");
    expect(seatState(cls, before)).toBe("open");
    expect(seatState({ ...cls, bookedCount: 2 }, before)).toBe("full");
    expect(seatState(cls, Date.parse("2026-12-01T10:00:00Z"))).toBe("ended");
    expect(seatState({ ...cls, status: "cancelled" }, before)).toBe("cancelled");
  });
});
