// GET /reports/monthly_accounts and /reports/day_book: which source is read, and what falls back to the ledgers.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/services/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/server/features/identity/credentials", () => ({ throttle: vi.fn(async () => 1) }));
vi.mock("@/server/features/branches", () => ({
  branch: vi.fn(async () => ({ id: "br_1", timeZone: "Asia/Kolkata", currency: "INR", defaultCountryCode: "+91" })),
  branchProjection: "b.id,b.name",
  defaultPolicies: {},
}));

import { makeContext } from "@/server/api/context";
import { dayBook, monthlyAccounts } from "@/server/features/account-reports";
import { reportRoutes } from "@/server/features/reports";
import { audit } from "@/server/services/audit";

const WINDOW = { branchId: "br_1", from: "2026-04-01", to: "2026-05-31", timeZone: "Asia/Kolkata", currency: "INR" };

async function run(name: string, query = "") {
  const calls: { text: string; values: unknown[] }[] = [];
  const db = {
    one: vi.fn(async (text: string, values: unknown[]) => {
      calls.push({ text, values });
      return { response: "{}", count: 0 };
    }),
    copy: vi.fn((text: string) => {
      calls.push({ text, values: [] });
      return new ReadableStream();
    }),
  };
  const url = `http://localhost/api/v1/reports/${name}?from=${WINDOW.from}&to=${WINDOW.to}${query}`;
  const context = makeContext(new NextRequest(url), db as never, { name });
  context.session = { id: "s", userId: "usr_1", role: "owner", branchId: "br_1" } as never;
  const response = await reportRoutes.find((r) => r.path === "/reports/{name}")!.handler(context);
  return { call: calls.at(-1)!, response: response as Response };
}

const serviceBody = (gross = 1500) => ({
  fromDay: WINDOW.from,
  toDay: WINDOW.to,
  rolledUpAt: "2026-05-31T09:00:00+00:00",
  months: [
    {
      month: "2026-04",
      grossPaymentsMinor: gross,
      refundsMinor: 100,
      netExpensesMinor: -50,
      paymentMethods: [
        { method: "cash", amountMinor: 1000 },
        { method: "razorpay", amountMinor: 500 },
      ],
    },
  ],
});

describe("account reports", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("FORGE_ANALYTICS_URL", "http://analytics:8090");
    vi.stubEnv("FORGE_ANALYTICS_TOKEN", "t".repeat(40));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("reads the monthly accounts from the analytics rollups when they are switched on", async () => {
    vi.stubEnv("FORGE_ANALYTICS_INSIGHTS", "on");
    const fetchMock = vi.fn(async () => Response.json(serviceBody()));
    vi.stubGlobal("fetch", fetchMock);
    const { call } = await run("monthly_accounts");
    expect(String((fetchMock.mock.calls as unknown[][])[0]![0])).toBe(
      "http://analytics:8090/v1/insights/monthly?from=2026-04-01&to=2026-05-31",
    );
    expect(call.text).not.toContain("forge.payments");
    expect(JSON.parse(call.values[2] as string)).toEqual([
      { month: "2026-04", kind: "payment", method: "cash", amount: 1000 },
      { month: "2026-04", kind: "payment", method: "razorpay", amount: 500 },
      { month: "2026-04", kind: "refund", method: null, amount: 100 },
      { month: "2026-04", kind: "expense", method: null, amount: -50 },
    ]);
    expect(JSON.parse(call.values.at(-1) as string)).toMatchObject({ rolledUpAt: "2026-05-31T09:00:00+00:00" });
  });

  it("offers Excel only when the service has answered for this period, and still reads the ledgers when it is off", async () => {
    const extras = async () => JSON.parse((await run("monthly_accounts")).call.values.at(-1) as string);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(serviceBody())),
    );
    const { call } = await run("monthly_accounts");
    expect(call.text).toContain("FROM forge.payments");
    expect(await extras()).toMatchObject({ excelAvailable: true });
    expect(await extras()).not.toHaveProperty("rolledUpAt");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 503 })),
    );
    expect(await extras()).toMatchObject({ excelAvailable: false });
    const unused = vi.fn();
    vi.stubGlobal("fetch", unused);
    vi.stubEnv("FORGE_ANALYTICS_TOKEN", "");
    expect(await extras()).toMatchObject({ excelAvailable: false });
    expect(unused).not.toHaveBeenCalled();
  });

  it("passes the workbook on for the session's own branch, and records the download", async () => {
    vi.stubEnv("FORGE_ANALYTICS_ACCESS_CLIENT_ID", "id.access");
    vi.stubEnv("FORGE_ANALYTICS_ACCESS_CLIENT_SECRET", "s".repeat(20));
    vi.mocked(audit).mockClear();
    const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
      async () => new Response("PK workbook"),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { response } = await run("monthly_accounts", "&format=xlsx");
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("http://analytics:8090/v1/exports/summary.xlsx?from=2026-04-01&to=2026-05-31");
    expect(init.headers).toMatchObject({
      Authorization: `Bearer ${"t".repeat(40)}`,
      "X-Forge-Role": "owner",
      "X-Forge-Branch": "br_1",
      "CF-Access-Client-Id": "id.access",
    });
    expect(await response.text()).toBe("PK workbook");
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="forge-monthly-accounts-2026-04-01-to-2026-05-31.xlsx"',
    );
    expect(vi.mocked(audit).mock.calls.map((c) => c.slice(1))).toEqual([
      ["report.exported", "report", "monthly_accounts", { format: "xlsx" }],
    ]);
  });

  it.each([
    ["is down", async () => Promise.reject(new TypeError("down"))],
    ["has an old rollup", async () => new Response("{}", { status: 503 })],
    ["answers with a page instead of a workbook", async () => new Response("<html>")],
    ["sends more than 5 MB", async () => new Response(new Uint8Array(5_242_881).fill(0x50))],
  ])("gives no file and no audit row when the service %s", async (_, answer) => {
    vi.mocked(audit).mockClear();
    vi.stubGlobal("fetch", vi.fn(answer));
    await expect(run("monthly_accounts", "&format=xlsx")).rejects.toMatchObject({
      status: 503,
      message: "The Excel file is not available right now. Download the CSV file instead.",
    });
    expect(audit).not.toHaveBeenCalled();
  });

  it("refuses Excel for a report that names people", async () => {
    await expect(run("day_book", "&format=xlsx")).rejects.toMatchObject({
      status: 422,
      message: "Excel is only available for Accounts by month.",
    });
  });

  it.each([
    ["the methods do not add up to the total", async () => Response.json(serviceBody(1600))],
    ["the service is down", async () => Promise.reject(new TypeError("down"))],
    ["the rollup is stale", async () => new Response("{}", { status: 503 })],
  ])("falls back to the ledgers when %s", async (_, answer) => {
    vi.stubEnv("FORGE_ANALYTICS_INSIGHTS", "on");
    vi.stubGlobal("fetch", vi.fn(answer));
    const { call } = await run("monthly_accounts");
    expect(call.text).toContain("FROM forge.payments");
    expect(call.values.slice(0, 4)).toEqual(["2026-04-01", "2026-05-31", "br_1", "Asia/Kolkata"]);
    expect(call.values.at(-1)).not.toContain("rolledUpAt");
  });

  it("never asks analytics for the day book, which lists single payments", async () => {
    vi.stubEnv("FORGE_ANALYTICS_INSIGHTS", "on");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { call, response } = await run("day_book", "&format=csv");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(call.text).toContain("forge.refunds");
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="forge-day-book-2026-04-01-to-2026-05-31.csv"',
    );
  });

  it("filters every ledger by the branch and downloads amounts in the currency's own decimals", () => {
    for (const report of [monthlyAccounts({ ...WINDOW, csv: true }, null), dayBook({ ...WINDOW, csv: true })]) {
      expect(report.sql.match(/branch_id=\$[13]\b/g)).toHaveLength(3);
      expect(report.sql).toContain("::numeric/100,2)");
      expect(report.columns).toHaveLength(report.keys.length);
    }
    expect(dayBook({ ...WINDOW, currency: "JPY", csv: true }).sql).toContain("::numeric/1,0)");
    expect(dayBook({ ...WINDOW, csv: false }).sql).toContain("::float8");
  });
});
