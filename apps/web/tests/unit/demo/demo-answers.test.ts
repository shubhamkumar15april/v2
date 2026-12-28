// The demo's made-up answers have the exact shape of the real ones, and the demo never claims to have saved anything.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DEMO_READS, demoAnswer } from "@/demo/demo-answers";
import { responseFaults } from "../../support/response-contract";

const IDS: Record<string, string> = { "/api/v1/leads/{id}": "ld_01", "/api/v1/reports/{name}": "cash_summary" };

describe("demo answers", () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-30T06:00:00Z") });
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  it.each(Object.keys(DEMO_READS).flatMap((path) => (["owner", "trainer", "member"] as const).map((r) => [path, r])))(
    "%s matches the contract for the %s",
    (path, role) => {
      const url = path.replace(/\{\w+\}/, IDS[path] ?? "m_01");
      const body = JSON.parse(JSON.stringify(demoAnswer(url, "GET", role as "owner"))) as unknown;
      expect(responseFaults("GET", path, 200, "application/json", body)).toEqual([]);
    },
  );

  it.each([
    "cash_summary",
    "outstanding_balances",
    "membership_status",
    "renewals",
    "attendance",
    "class_bookings",
    "expenses",
    "lead_funnel",
    "monthly_accounts",
    "day_book",
  ])("has rows for the %s report inside its period", (name) => {
    const body = demoAnswer(`/api/v1/reports/${name}?from=2026-10-01&to=2026-12-05`, "GET", "owner") as {
      rows?: unknown[];
      stages?: unknown[];
    };
    expect((body.rows ?? body.stages)?.length).toBeGreaterThan(2);
  });

  it("refuses a write and an unknown record", () => {
    expect(() => demoAnswer("/api/v1/expenses", "POST", "owner")).toThrow("nothing is saved");
    expect(() => demoAnswer("/api/v1/leads/none", "GET", "owner")).toThrow("no sample data");
  });
});
