import { describe, expect, it } from "vitest";
import { monthlyEquivalent, planFigures } from "@/modules/catalog/lib/plan-figures";

const plan = (priceMinor: number, durationDays: number, active = true, freezeAllowed = true) => ({
  active,
  current: { priceMinor, durationDays, currency: "INR", freezeAllowed },
});

describe("plan figures", () => {
  it("gives a 30-day price only for plans longer than a month", () => {
    expect(monthlyEquivalent({ priceMinor: 280000, durationDays: 30 })).toBeNull();
    expect(monthlyEquivalent({ priceMinor: 720000, durationDays: 90 })).toBe(240000);
  });

  it("counts plans on sale only, and ignores short passes for the lowest price", () => {
    const figures = planFigures([
      plan(280000, 30),
      plan(720000, 90, true, false),
      plan(10000, 1),
      plan(100, 365, false),
    ]);
    expect(figures).toMatchObject({ onSale: 3, longestDays: 90, freezable: 2 });
    expect(figures.lowest).toMatchObject({ minor: 240000, currency: "INR" });
  });

  it("shows nothing for a branch without plans", () => {
    expect(planFigures([])).toEqual({ onSale: 0, lowest: null, longestDays: null, freezable: 0 });
  });
});
