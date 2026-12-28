// The sample gym is always "today": its records move together, so its lists, reports and charts agree.
import { describe, expect, it } from "vitest";
import { shiftDemoDates } from "@/demo/demo-dates";
import { createInitialDemoState } from "@/demo/demo-fixtures";
import { demoReport } from "@/demo/demo-reports";

const report = (name: string, from: string, to: string, state = createInitialDemoState()) =>
  demoReport(name, new URLSearchParams({ from, to }), state, { expenses: [], funnel: {} })!;

describe("demo dates", () => {
  it("moves every record by the same days and leaves other text alone", () => {
    const before = createInitialDemoState();
    const after = shiftDemoDates(before, "2026-12-28");
    expect(after.todayGymDay).toBe("2026-12-28");
    expect(after.attendance[0]).toMatchObject({ gymDay: "2026-12-28", checkedInAt: "2026-12-28T01:30:00Z" });
    expect(after.memberships[0]).toMatchObject({ startDate: "2026-08-29", endDate: "2027-08-28" });
    expect(after.invoices.map((i) => i.number)).toEqual(before.invoices.map((i) => i.number));
    expect(shiftDemoDates(before, before.todayGymDay)).toBe(before);
  });

  it("has an invoice for every membership and money behind every paid one", () => {
    const { memberships, invoices, allocations } = createInitialDemoState();
    for (const s of memberships) expect(invoices.filter((i) => i.membershipId === s.id)).toHaveLength(1);
    for (const invoice of invoices) {
      const paid = allocations.filter((a) => a.invoiceId === invoice.id).reduce((n, a) => n + a.amountMinor, 0);
      if (invoice.status === "paid") expect(paid).toBe(invoice.totalMinor);
      else expect(paid).toBeLessThan(invoice.totalMinor);
    }
  });

  it("gives the same money in the cash summary, the monthly accounts and the day book", () => {
    const { payments } = createInitialDemoState();
    const total = payments.reduce((n, p) => n + p.amountMinor, 0);
    const [from, to] = ["2026-08-01", "2026-11-30"];
    expect(report("cash_summary", from, to).grossPaymentsMinor).toBe(total);
    expect(report("monthly_accounts", from, to).totalReceivedMinor).toBe(total);
    expect(report("day_book", from, to).totalMoneyInMinor).toBe(total);
  });
});
