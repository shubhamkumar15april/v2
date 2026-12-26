import { describe, expect, it } from "vitest";
import {
  assignmentPeriod,
  checkInSourceLabel,
  currentMembership,
  membershipStanding,
} from "@/modules/members/screens/member-detail/member-detail-model";

const base = { startDate: "2026-08-01", endDate: "2026-12-10", planName: "Annual" };

describe("membershipStanding", () => {
  it("counts the days left on an active plan in branch days, warning in the last week", () => {
    expect(membershipStanding({ ...base, status: "active" }, "2026-11-30")).toEqual({
      value: "10 days left",
      hint: "Annual · ends 10 Dec 2026",
      tone: "success",
    });
    expect(membershipStanding({ ...base, status: "active" }, "2026-12-03").tone).toBe("warning");
    expect(membershipStanding({ ...base, status: "active" }, "2026-12-09").value).toBe("1 day left");
    expect(membershipStanding({ ...base, status: "active" }, "2026-12-10").value).toBe("Ends today");
    expect(membershipStanding({ ...base, status: "active" }, "2026-12-11")).toMatchObject({
      value: "Ended",
      tone: "danger",
    });
  });

  it("describes scheduled, frozen, expired and cancelled plans without a day count", () => {
    expect(membershipStanding({ ...base, status: "scheduled" }, "2026-07-01")).toMatchObject({
      value: "Starts 1 Aug 2026",
      tone: "accent",
    });
    expect(membershipStanding({ ...base, status: "frozen" }, "2026-11-30")).toMatchObject({
      value: "Frozen",
      tone: "warning",
    });
    expect(membershipStanding({ ...base, status: "expired" }, "2026-12-30")).toEqual({
      value: "Expired",
      hint: "Annual · ended 10 Dec 2026",
      tone: "danger",
    });
    expect(membershipStanding({ ...base, status: "cancelled", planName: null }, "2026-11-30")).toEqual({
      value: "Cancelled",
      hint: "Membership",
      tone: "danger",
    });
  });

  it("asks for a plan when the member has none", () => {
    expect(membershipStanding(null, "2026-11-30")).toEqual({
      value: "No plan",
      hint: "Enroll the member in a plan",
      tone: "warning",
    });
  });
});

describe("member profile helpers", () => {
  it("picks the live membership before the latest one", () => {
    const rows = [
      { id: "old", status: "expired" },
      { id: "next", status: "scheduled" },
    ];
    expect(currentMembership(rows)?.id).toBe("next");
    expect(currentMembership([{ id: "only", status: "cancelled" }])?.id).toBe("only");
    expect(currentMembership([])).toBeNull();
  });

  it("labels check-in sources and trainer periods for people, not codes", () => {
    expect(checkInSourceLabel("desk")).toBe("Front desk");
    expect(checkInSourceLabel("manual_override")).toBe("Override");
    expect(checkInSourceLabel("kiosk_scan")).toBe("Kiosk scan");
    expect(assignmentPeriod("2026-08-01", null)).toBe("1 Aug 2026 → Present");
    expect(assignmentPeriod("2026-08-01", "2026-09-15")).toBe("1 Aug 2026 → 15 Sept 2026");
  });
});
