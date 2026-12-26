import { describe, expect, it } from "vitest";
import { periodWindow } from "@/modules/reports/lib/report-periods";

describe("report periods", () => {
  it("uses the branch's financial year, before and after its first month", () => {
    expect(periodWindow("this_year", "2026-12-24", 4)).toEqual({ fromDay: "2026-04-01", toDay: "2026-12-24" });
    expect(periodWindow("last_year", "2026-12-24", 4)).toEqual({ fromDay: "2025-04-01", toDay: "2026-03-31" });
    expect(periodWindow("this_year", "2027-02-10", 4)).toEqual({ fromDay: "2026-04-01", toDay: "2027-02-10" });
    expect(periodWindow("last_year", "2027-02-10", 1)).toEqual({ fromDay: "2026-01-01", toDay: "2026-12-31" });
  });

  it("covers whole months across a year end and a leap year", () => {
    expect(periodWindow("last_month", "2027-01-05", 4)).toEqual({ fromDay: "2026-12-01", toDay: "2026-12-31" });
    expect(periodWindow("last_month", "2028-03-31", 4)).toEqual({ fromDay: "2028-02-01", toDay: "2028-02-29" });
    expect(periodWindow("this_month", "2026-12-24", 4)).toEqual({ fromDay: "2026-12-01", toDay: "2026-12-24" });
    expect(periodWindow("last_30_days", "2026-12-24", 4)).toEqual({ fromDay: "2026-11-25", toDay: "2026-12-24" });
  });
});
