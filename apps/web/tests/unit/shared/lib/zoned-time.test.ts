import { describe, expect, it } from "vitest";
import { dayInZone, zonedWallTimeToIso, zonedTimestamp, wallInputToIso } from "@/shared/lib/zoned-time";

describe("zoned wall-clock time", () => {
  it("reads a typed time as the branch's local time, not UTC", () => {
    expect(zonedWallTimeToIso("2026-12-23", "07:00", "Asia/Kolkata")).toBe("2026-12-23T01:30:00.000Z");
    expect(zonedWallTimeToIso("2026-12-23", "07:00", "UTC")).toBe("2026-12-23T07:00:00.000Z");
    expect(zonedWallTimeToIso("2026-12-23", "07:00", "America/New_York")).toBe("2026-12-23T12:00:00.000Z");
  });

  it("follows daylight saving time", () => {
    expect(zonedWallTimeToIso("2026-07-01", "09:30", "Europe/London")).toBe("2026-07-01T08:30:00.000Z");
    expect(zonedWallTimeToIso("2026-01-15", "09:30", "Europe/London")).toBe("2026-01-15T09:30:00.000Z");
  });

  it("crosses midnight back to the previous UTC day", () => {
    expect(zonedWallTimeToIso("2026-12-23", "02:00", "Asia/Kolkata")).toBe("2026-12-22T20:30:00.000Z");
  });

  it("gives today's date in the branch zone", () => {
    const lateUtcEvening = new Date("2026-12-22T20:00:00.000Z");
    expect(dayInZone(lateUtcEvening, "Asia/Kolkata")).toBe("2026-12-23");
    expect(dayInZone(lateUtcEvening, "UTC")).toBe("2026-12-22");
  });
});

describe("zonedTimestamp", () => {
  it("shows an instant at second precision in the branch zone", () => {
    expect(zonedTimestamp("2026-12-22T11:44:55.123Z", "Asia/Kolkata")).toBe("2026-12-22 17:14:55");
    expect(zonedTimestamp("2026-12-22T20:00:05Z", "Asia/Kolkata")).toBe("2026-12-23 01:30:05");
    expect(zonedTimestamp("2026-12-22T11:44:55Z", "UTC")).toBe("2026-12-22 11:44:55");
  });

  it("returns unparseable input unchanged", () => {
    expect(zonedTimestamp("not a date", "UTC")).toBe("not a date");
  });
});

describe("wallInputToIso", () => {
  it("reads a datetime-local value as branch wall time", () => {
    expect(wallInputToIso("2026-12-22T16:58", "Asia/Kolkata")).toBe("2026-12-22T11:28:00.000Z");
    expect(wallInputToIso("2026-07-01T09:00", "Europe/London")).toBe("2026-07-01T08:00:00.000Z");
  });
});
