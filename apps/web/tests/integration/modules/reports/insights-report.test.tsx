// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { InsightsReport, type InsightsFigures } from "@/modules/reports/screens/insights/insights-report";

afterEach(cleanup);

const figures: InsightsFigures = {
  fromDay: "2026-11-26",
  toDay: "2026-12-25",
  currency: "INR",
  grossPaymentsMinor: 500000,
  refundsMinor: 50000,
  netCashCollectedMinor: 450000,
  netExpensesMinor: 150000,
  attendanceSeries: [{ day: "2026-12-24", count: 6 }],
  moneySeries: [
    { day: "2026-12-23", netCashCollectedMinor: 500000 },
    { day: "2026-12-25", netCashCollectedMinor: -50000 },
  ],
  previous: {
    fromDay: "2026-10-27",
    toDay: "2026-11-25",
    netCashCollectedMinor: 400000,
    netExpensesMinor: 150000,
    checkInsCount: 0,
  },
  source: "payments, refunds, expenses, attendance",
  limitations: "As recorded in Forge; excludes external bank reconciliation.",
  openRecordChecks: 0,
};

it("shows one money statement, the charts with their figures, and the source and limits", () => {
  render(<InsightsReport figures={figures} pageSize={20} compact={false} />);
  const metrics = screen.getByRole("region", { name: "Period metrics" });
  expect(metrics.textContent).toContain("₹3,000.00left after expenses");
  expect(within(metrics).getByText("Net collected").nextElementSibling?.textContent).toBe("₹4,500.00");
  expect(metrics.textContent).toContain("20% more than ₹2,500.00 in the days before");
  expect(metrics.textContent).toContain("Compared with 0 in the days before");
  expect(screen.getByRole("slider", { name: "Check-ins" }).getAttribute("aria-valuetext")).toMatch(/^Highest: 6 on/);
  // The arrow keys read out one day after another, a day with more refunds than payments included.
  const money = screen.getByRole("slider", { name: /Money collected/ });
  expect(money.getAttribute("aria-valuetext")).toMatch(/^Highest: ₹5,000\.00 on/);
  fireEvent.keyDown(money, { key: "End" });
  expect(money.getAttribute("aria-valuetext")).toMatch(/^-₹500\.00 on/);
  fireEvent.keyDown(money, { key: "ArrowLeft" });
  expect(money.getAttribute("aria-valuetext")).toMatch(/^₹0\.00 on/);
  expect(screen.getByText(/Source: payments, refunds, expenses, attendance\. As recorded in Forge/)).toBeTruthy();
  // 20 of 30 days, until asked for all.
  const table = screen.getByRole("table", { name: "Daily figures data table", hidden: true });
  expect(within(table).getAllByRole("row", { hidden: true })).toHaveLength(21);
  fireEvent.click(screen.getByText("Show all 30 days"));
  expect(within(table).getAllByRole("row", { hidden: true })).toHaveLength(31);
  // What needs doing stays on the Gym desk; only an open record check is mentioned here.
  expect(screen.queryByRole("link")).toBeNull();
});

it("leaves expenses out where they are not kept, and says when nobody came", () => {
  render(
    <InsightsReport
      figures={{ ...figures, netExpensesMinor: null, attendanceSeries: [], moneySeries: [], openRecordChecks: 2 }}
      pageSize={20}
      compact
    />,
  );
  expect(screen.queryByText("Expenses")).toBeNull();
  expect(screen.getByText("No payments recorded in this period.")).toBeTruthy();
  expect(screen.getByText("No check-ins recorded in this period.")).toBeTruthy();
  expect(screen.getByRole("link", { name: /2 record checks are open/ }).getAttribute("href")).toBe(
    "/admin/reconciliation",
  );
});
