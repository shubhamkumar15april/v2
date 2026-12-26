import { describe, expect, it } from "vitest";
import { checkInFigures, formatAverage } from "@/modules/reports/lib/insights-model";

describe("Analytics check-in figures", () => {
  it("counts days without a check-in towards the average", () => {
    const figures = checkInFigures(
      [
        { day: "2026-12-21", count: 4 },
        { day: "2026-12-23", count: 10 },
      ],
      "2026-12-19",
      "2026-12-25",
    );
    expect(figures).toMatchObject({ total: 14, dailyAverage: 2, weekly: false });
    expect(figures.busiestDay).toEqual({ day: "2026-12-23", count: 10 });
    expect(figures.days).toHaveLength(7);
    expect(figures.weekdays?.map((day) => day.average)).toEqual([4, 0, 10, 0, 0, 0, 0]);
  });

  it("groups a long period by week, from Monday, without losing a check-in", () => {
    const figures = checkInFigures([{ day: "2026-11-01", count: 3 }], "2026-10-29", "2026-12-25");
    expect(figures.weekly).toBe(true);
    // 29 October 2026 is a Thursday: the first column is the rest of that week.
    expect(figures.columns.slice(0, 2)).toEqual([
      { fromDay: "2026-10-29", toDay: "2026-11-01", count: 3 },
      { fromDay: "2026-11-02", toDay: "2026-11-08", count: 0 },
    ]);
    expect(figures.columns.reduce((sum, column) => sum + column.count, 0)).toBe(figures.total);
  });

  it("has no busiest day in an empty period", () => {
    expect(checkInFigures([], "2026-12-19", "2026-12-25")).toMatchObject({
      total: 0,
      dailyAverage: 0,
      busiestDay: null,
    });
    expect(formatAverage(3.44)).toBe("3.4");
    expect(formatAverage(3)).toBe("3");
    expect(formatAverage(0.02)).toBe("under 0.1");
  });
});
