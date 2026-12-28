import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { makeContext } from "@/server/api/context";
import { reportRoutes } from "@/server/features/reports";
import { analyticsDailyTotals, analyticsEnabled } from "@/server/platform/analytics";
import type { Session } from "@/server/domain/access";

const branchRow = {
  id: "br_flagship",
  name: "Flagship",
  timeZone: "UTC",
  currency: "INR",
  defaultCountryCode: "+91",
  financialYearStartMonth: 4,
  isDefault: true,
  version: 1,
};

const attentionRow = { overdueMaintenanceCount: 2, openReconciliationIncidentsCount: 1, dueLeadFollowUpsCount: 0 };

function fakeDb() {
  const sql: string[] = [];
  const db = {
    one: vi.fn(async (text: string) => {
      sql.push(text);
      if (text.includes("FROM forge.branches b")) return branchRow;
      if (text.includes("AS days")) {
        return {
          days: [
            { day: "2026-12-10", payments: 700, refunds: 0, expenses: 20, visits: 3 },
            { day: "2026-12-20", payments: 1000, refunds: 100, expenses: 50, visits: 2 },
            { day: "2026-12-21", payments: 0, refunds: 0, expenses: 5, visits: 0 },
          ],
          attention: attentionRow,
        };
      }
      if (text.includes("overdueMaintenanceCount")) return attentionRow;
      return undefined;
    }),
    rows: vi.fn(async (text: string) => {
      sql.push(text);
      return [{ day: "2026-12-20", count: 2 }];
    }),
  };
  return { db, sql };
}

async function summary(db: unknown, role = "manager") {
  const request = new NextRequest("http://localhost/api/v1/insights/summary?period=7d");
  const context = makeContext(request, db as never, {});
  context.session = {
    id: "sess_1",
    userId: "usr_1",
    role,
    branchId: "br_flagship",
    branchName: "Flagship",
    branchTimeZone: "UTC",
    branchCurrency: "INR",
  } as never;
  const route = reportRoutes.find((r) => r.path === "/insights/summary");
  if (!route) throw new Error("route missing");
  return (await route.handler(context)) as Record<string, unknown>;
}

function serviceBody(fromDay: string, toDay: string) {
  return {
    branchId: "br_flagship",
    fromDay,
    toDay,
    grossPaymentsMinor: 9000,
    refundsMinor: 1000,
    netExpensesMinor: 300,
    checkInsCount: 4,
    attendanceSeries: [{ day: toDay, count: 4 }],
    rolledUpAt: "2026-12-21T09:00:00+00:00",
  };
}

describe("analytics service flag for /insights/summary (ADR 0009)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-21T10:00:00Z"), toFake: ["Date"] });
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const enable = () => {
    vi.stubEnv("FORGE_ANALYTICS_INSIGHTS", "on");
    vi.stubEnv("FORGE_ANALYTICS_URL", "http://analytics:8090/");
    vi.stubEnv("FORGE_ANALYTICS_TOKEN", "x".repeat(40));
  };

  it("is off by default and needs the URL and token as well as the flag", () => {
    expect(analyticsEnabled("insights")).toBe(false);
    vi.stubEnv("FORGE_ANALYTICS_INSIGHTS", "on");
    expect(analyticsEnabled("insights")).toBe(false);
    enable();
    expect(analyticsEnabled("insights")).toBe(true);
  });

  it("keeps the SQL path when the flag is off and never calls the service", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { db, sql } = fakeDb();
    const result = await summary(db);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      grossPaymentsMinor: 1000,
      netExpensesMinor: 55,
      attendanceSeries: [{ day: "2026-12-20", count: 2 }],
      moneySeries: [{ day: "2026-12-20", netCashCollectedMinor: 900 }],
      previous: { fromDay: "2026-12-08", toDay: "2026-12-14", netCashCollectedMinor: 700, checkInsCount: 3 },
    });
    expect(result.attention).toMatchObject(attentionRow);
    expect(sql.some((s) => s.includes("FROM forge.payments"))).toBe(true);
  });

  it("serves the summary from the service, scoped to the session, without touching the ledgers", async () => {
    enable();
    const fetchMock = vi.fn(async (url: string) => {
      const u = new URL(url);
      return Response.json(serviceBody(u.searchParams.get("from")!, u.searchParams.get("to")!));
    });
    vi.stubGlobal("fetch", fetchMock);
    const { db, sql } = fakeDb();
    const result = await summary(db);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://analytics:8090/v1/insights/daily-totals?from=2026-12-15&to=2026-12-21");
    expect(init.headers).toMatchObject({
      Authorization: `Bearer ${"x".repeat(40)}`,
      "X-Forge-Role": "manager",
      "X-Forge-Branch": "br_flagship",
    });
    expect(result).toMatchObject({
      period: "7d",
      fromDay: "2026-12-15",
      toDay: "2026-12-21",
      currency: "INR",
      grossPaymentsMinor: 9000,
      refundsMinor: 1000,
      netCashCollectedMinor: 8000,
      netExpensesMinor: 300,
      checkInsCount: 4,
      attendanceSeries: [{ day: "2026-12-21", count: 4 }],
      source: "payments, refunds, expenses, attendance",
    });
    expect(result.limitations).toContain("2026-12-21T09:00:00+00:00");
    // Only the attention counts ran; no payments, refunds, expenses or attendance query.
    expect(sql).toHaveLength(1);
    expect(sql.join()).not.toMatch(/forge\.(payments|refunds|expenses|attendance)/);
    expect(result.attention).toMatchObject(attentionRow);
  });

  it.each([
    ["a 503 (no or stale rollup)", async () => new Response("{}", { status: 503 })],
    ["a network error", async () => Promise.reject(new TypeError("fetch failed"))],
    ["a window the service did not answer for", async () => Response.json(serviceBody("2026-01-01", "2026-01-07"))],
    [
      "a malformed body",
      async (url: string) => {
        const u = new URL(url);
        return Response.json({
          ...serviceBody(u.searchParams.get("from")!, u.searchParams.get("to")!),
          checkInsCount: -1,
        });
      },
    ],
  ])("falls back to SQL on %s", async (_name, impl) => {
    enable();
    vi.stubGlobal("fetch", vi.fn(impl));
    const { db, sql } = fakeDb();
    const result = await summary(db);
    expect(result.grossPaymentsMinor).toBe(1000);
    expect(result.netCashCollectedMinor).toBe(900);
    expect(sql.some((s) => s.includes("FROM forge.payments"))).toBe(true);
  });

  it("sends a timeout signal and refuses to follow redirects", async () => {
    enable();
    const fetchMock = vi.fn(async () => new Response(null, { status: 302, headers: { Location: "http://x" } }));
    vi.stubGlobal("fetch", fetchMock);
    const session = { role: "owner", branchId: "br_flagship" } as Session;
    expect(await analyticsDailyTotals(session, "2026-12-01", "2026-12-07", "trace")).toBeNull();
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.redirect).toBe("manual");
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });
});
