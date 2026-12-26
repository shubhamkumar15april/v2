import { describe, expect, it } from "vitest";
import type { DemoState } from "@/demo/types";
import { classFillPercent, demoOverviewItem, periodDays } from "@/modules/organization/lib/branch-comparison";

const emptyState = {
  branch: { id: "br", name: "Demo", currency: "INR", timeZone: "Asia/Kolkata" },
  todayGymDay: "2026-12-24",
  ...Object.fromEntries(
    ["memberships", "members", "payments", "refunds", "attendance", "classes", "bookings"].map((k) => [k, []]),
  ),
} as unknown as DemoState;

describe("all-branches comparison", () => {
  it("gives the share of class places filled, and none when no class ran", () => {
    const row = demoOverviewItem(emptyState, "this-month");
    expect(classFillPercent({ ...row, classBooked: 8, classCapacity: 16 })).toBe(50);
    expect(classFillPercent(row)).toBeNull();
  });

  it("counts periods in whole days, across a year end", () => {
    expect(periodDays("this-month", "2026-12-24")).toEqual({ fromDay: "2026-12-01", toDay: "2026-12-24" });
    expect(periodDays("last-month", "2027-01-05")).toEqual({ fromDay: "2026-12-01", toDay: "2026-12-31" });
    expect(periodDays("last-30-days", "2027-01-05")).toEqual({ fromDay: "2026-12-07", toDay: "2027-01-05" });
  });

  it("builds the demo row by the server's rules, in the branch's own days", () => {
    const membership = {
      planVersionId: "v",
      previousMembershipId: null,
      status: "active",
      cancelEffectiveDate: null,
      priceMinor: 1,
      currency: "INR",
    };
    const state = {
      branch: { id: "br", name: "Demo", currency: "INR", timeZone: "Asia/Kolkata" },
      todayGymDay: "2026-12-24",
      memberships: [
        { ...membership, id: "s1", memberId: "m1", startDate: "2026-11-01", endDate: "2026-12-30" },
        { ...membership, id: "s2", memberId: "m2", startDate: "2026-11-01", endDate: "2026-12-28" },
        {
          ...membership,
          id: "s3",
          memberId: "m2",
          previousMembershipId: "s2",
          status: "scheduled",
          startDate: "2026-12-29",
          endDate: "2027-01-28",
        },
      ],
      // 20:00 UTC on 30 November is already 1 December in Kolkata.
      members: [{ createdAt: "2026-11-30T20:00:00Z" }, { createdAt: "2026-11-30T10:00:00Z" }],
      payments: [
        { amountMinor: 900, receivedAt: "2026-12-02T10:00:00Z" },
        { amountMinor: 50, receivedAt: "2026-11-02T10:00:00Z" },
      ],
      refunds: [{ amountMinor: 100, createdAt: "2026-12-03T10:00:00Z" }],
      attendance: [{ gymDay: "2026-12-01" }, { gymDay: "2026-11-30" }],
      classes: [
        { id: "c1", status: "scheduled", startsAt: "2026-12-05T10:00:00Z", capacity: 10 },
        { id: "c2", status: "cancelled", startsAt: "2026-12-05T10:00:00Z", capacity: 10 },
      ],
      bookings: [
        { classId: "c1", status: "booked" },
        { classId: "c1", status: "waitlisted" },
        { classId: "c2", status: "booked" },
      ],
    } as unknown as DemoState;
    expect(demoOverviewItem(state, "this-month")).toMatchObject({
      activeMembers: 2,
      checkIns: 1,
      paymentsMinor: 900,
      refundsMinor: 100,
      expensesMinor: 0,
      newMembers: 1,
      renewals: 0,
      expiringSoon: 1,
      classBooked: 1,
      classCapacity: 10,
    });
  });
});
