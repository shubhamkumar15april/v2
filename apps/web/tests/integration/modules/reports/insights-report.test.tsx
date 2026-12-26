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
  source: "payments, refunds, expenses, attendance",
  limitations: "As recorded in Forge; excludes external bank reconciliation.",
  openRecordChecks: 0,
};

it("shows one money statement, one chart with its figures, and the source and limits", () => {
  render(<InsightsReport figures={figures} pageSize={20} compact={false} />);
  const metrics = screen.getByRole("region", { name: "Period metrics" });
  expect(metrics.textContent).toContain("₹3,000.00left after expenses");
  expect(within(metrics).getByText("Net collected").nextElementSibling?.textContent).toBe("₹4,500.00");
  expect(screen.getByRole("img", { name: /Highest: 6 on/ })).toBeTruthy();
  expect(screen.getByText(/Source: payments, refunds, expenses, attendance\. As recorded in Forge/)).toBeTruthy();
  // 20 of 30 days, until asked for all.
  const table = screen.getByRole("table", { name: "Daily check-ins data table", hidden: true });
  expect(within(table).getAllByRole("row", { hidden: true })).toHaveLength(21);
  fireEvent.click(screen.getByText("Show all 30 days"));
  expect(within(table).getAllByRole("row", { hidden: true })).toHaveLength(31);
  // What needs doing stays on the Gym desk; only an open record check is mentioned here.
  expect(screen.queryByRole("link")).toBeNull();
});

it("leaves expenses out where they are not kept, and says when nobody came", () => {
  render(
    <InsightsReport
      figures={{ ...figures, netExpensesMinor: null, attendanceSeries: [], openRecordChecks: 2 }}
      pageSize={20}
      compact
    />,
  );
  expect(screen.queryByText("Expenses")).toBeNull();
  expect(screen.getByText("No check-ins recorded in this period.")).toBeTruthy();
  expect(screen.getByRole("link", { name: /2 record checks are open/ }).getAttribute("href")).toBe(
    "/admin/reconciliation",
  );
});
