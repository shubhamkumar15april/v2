import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

vi.mock("@/server/services/branches", async () => ({
  branch: vi.fn(async () => ({
    id: "br_flagship",
    name: "Forge Flagship",
    timeZone: "Asia/Kolkata",
    currency: "INR",
    defaultCountryCode: "+91",
    financialYearStartMonth: 4,
    isDefault: true,
    version: 1,
  })),
  sessionBranch: () => ({ id: "br_flagship", name: "Forge Flagship", timeZone: "Asia/Kolkata", currency: "INR" }),
  branchProjection: "b.id,b.name",
  defaultPolicies: {},
}));

import { makeContext } from "@/server/api/context";
import { alertRoutes } from "@/server/features/alerts";
import { management } from "@/server/domain/access";

function fakeDb() {
  const queries: Array<{ sql: string; values?: unknown[] }> = [];
  const one = vi.fn(async (sql: string, values?: unknown[]) => {
    queries.push({ sql, values });
    return {
      expiring: { count: 3, window_days: 10, items: [{ membershipId: "ms_1" }] },
      dues: { count: 2, outstanding: 4500, items: [] },
      access: { expired: 4, frozen: 1, none: 2 },
      failed: { count: 1, items: [{ id: "evt_1" }] },
      jobs: [
        { job: "ledger_reconciliation", state: "ok", lastSucceededAt: "2026-12-27T00:03:00Z", lastError: null },
        { job: "membership_lifecycle", state: "failing", lastSucceededAt: null, lastError: "23514 mem_1" },
      ],
    };
  });
  return { queries, db: { one, many: vi.fn(async () => []), query: vi.fn() } };
}

function context(url: string, db: unknown) {
  const ctx = makeContext(new NextRequest(url), db as never, {});
  ctx.session = {
    id: "sess_1",
    userId: "usr_1",
    role: "owner",
    branchId: "br_flagship",
    branchName: "Forge Flagship",
    branchCurrency: "INR",
    branchTimeZone: "Asia/Kolkata",
    branchClosed: false,
    displayName: "Owner",
    email: "owner@example.com",
    expiresAt: new Date(Date.now() + 3600_000),
    mustChangePassword: false,
    memberId: null,
    trainerId: null,
    authUserId: "auth_1",
    authSessionId: "asess_1",
  };
  return ctx;
}

describe("GET /alerts", () => {
  const route = alertRoutes.find((r) => r.method === "GET" && r.path === "/alerts")!;

  it("is limited to owners and managers", () => {
    expect(route.access).toBe(management);
  });

  it("returns every alert group, read in one statement scoped to the session's branch", async () => {
    const { db, queries: all } = fakeDb();
    const body = (await route.handler(context("http://localhost/api/v1/alerts", db))) as Record<string, unknown>;
    expect(body).toMatchObject({
      currency: "INR",
      expiringPlans: { count: 3, windowDays: 10, items: [{ membershipId: "ms_1" }] },
      overdueDues: { count: 2, outstandingMinor: 4500, items: [] },
      inactiveMembers: { count: 7, expired: 4, frozen: 1, noPlan: 2 },
      failedPayments: { count: 1, days: 7, items: [{ id: "evt_1" }] },
      backgroundJobs: { count: 1, items: [{ state: "ok" }, { state: "failing", lastError: "23514 mem_1" }] },
    });
    // Looking for a table that an update may still have to add happens once per process.
    const queries = all.filter((q) => !q.sql.includes("to_regclass"));
    expect(queries).toHaveLength(1);
    // An attempt whose payment was recorded after all is left out (OwnerAlertsTests proves it on PostgreSQL).
    expect(queries.find((q) => q.sql.includes("WITH failed AS"))!.sql).toMatch(
      /NOT EXISTS \(SELECT 1 FROM forge\.payments/,
    );
    for (const q of queries) expect(q.values?.[0]).toBe("br_flagship");
  });

  it("rejects unknown query parameters", async () => {
    const { db } = fakeDb();
    await expect(route.handler(context("http://localhost/api/v1/alerts?days=3", db))).rejects.toThrow();
  });
});
