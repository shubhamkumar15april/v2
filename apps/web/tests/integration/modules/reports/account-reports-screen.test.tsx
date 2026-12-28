// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiFetch = vi.fn();

vi.mock("@/shared/config/mode", async (original) => ({
  ...(await original<object>()),
  isDemoMode: () => false,
}));
vi.mock("@/shared/lib/use-branch-time-zone", () => ({
  useBranchToday: () => "2026-12-24",
}));
vi.mock("@/shared/lib/use-branch-profile", () => ({
  useBranchProfile: () => ({ timeZone: "Asia/Kolkata", currency: "INR", financialYearStartMonth: 4 }),
}));
vi.mock("@/shared/layout/section-customizer", () => ({ ViewCustomizer: () => null }));
vi.mock("@/shared/customization/preferences", () => ({
  useCustomization: () => ({
    prefs: { views: { reports: { defaultFilter: "", pageSize: 50, density: "comfortable" } } },
  }),
}));
vi.mock("@/shared/auth/session-context", () => ({
  ApiProblemError: class extends Error {},
  useSession: () => ({ authenticated: true, apiFetch }),
  useOptionalSession: () => null,
}));

import { ReportsScreen } from "@/modules/reports";

describe("Reports: accounts for the accountant", () => {
  beforeEach(() => {
    apiFetch.mockImplementation(async (url: string) => ({
      data: url.includes("monthly_accounts")
        ? {
            // The order PostgreSQL's jsonb gives, not the order an accountant reads.
            totalBalanceMinor: 130050,
            totalReceivedMinor: 150050,
            rows: [{ upiMinor: 0, cashMinor: 150050, month: "2026-04", balanceMinor: 130050, receivedMinor: 150050 }],
            report: "monthly_accounts",
            excelAvailable: true,
            from: "2026-04-01",
            to: "2026-12-24",
            timeZone: "Asia/Kolkata",
            currency: "INR",
          }
        : { rows: [], currency: "INR" },
    }));
  });
  afterEach(cleanup);

  it("opens the monthly accounts on the financial year, in reading order", async () => {
    render(<ReportsScreen />);
    fireEvent.change(screen.getByLabelText("Report"), { target: { value: "monthly_accounts" } });
    expect(await screen.findByRole("cell", { name: "Apr 2026" })).toBeTruthy();
    expect(apiFetch.mock.calls.at(-1)![0]).toBe(
      "/api/v1/reports/monthly_accounts?from=2026-04-01&to=2026-12-24&format=json",
    );
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "Month",
      "Cash",
      "UPI",
      "Received",
      "Balance",
    ]);
    const totals = screen.getAllByText(/^Total /).map((t) => t.textContent);
    expect(totals).toEqual(["Total received", "Total balance"]);
    expect(within(screen.getByRole("table")).queryByText("Asia/Kolkata")).toBeNull();
    expect(screen.getByRole("link", { name: "Download CSV" }).getAttribute("href")).toContain(
      "monthly_accounts?from=2026-04-01&to=2026-12-24&format=csv",
    );
    expect(screen.getByRole("link", { name: "Download Excel" }).getAttribute("href")).toBe(
      "/api/v1/reports/monthly_accounts?from=2026-04-01&to=2026-12-24&format=xlsx",
    );
    // Not for a period the answer on screen is not about, nor for another report.
    fireEvent.change(screen.getByLabelText("Period"), { target: { value: "last_month" } });
    expect(screen.queryByRole("link", { name: "Download Excel" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Report"), { target: { value: "day_book" } });
    expect(screen.queryByRole("link", { name: "Download Excel" })).toBeNull();
  });

  it("uses the period that was picked, and own dates once a date is typed", async () => {
    render(<ReportsScreen />);
    fireEvent.change(screen.getByLabelText("Period"), { target: { value: "last_month" } });
    expect((screen.getByLabelText(/^From/) as HTMLInputElement).value).toBe("2026-11-01");
    fireEvent.change(screen.getByLabelText(/^To/), { target: { value: "2026-11-15" } });
    expect((screen.getByLabelText("Period") as HTMLSelectElement).value).toBe("custom");
    expect((screen.getByLabelText(/^From/) as HTMLInputElement).value).toBe("2026-11-01");
  });
});
