import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/services/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/server/features/biometrics", () => ({ syncMemberBiometricsBestEffort: vi.fn(async () => undefined) }));
vi.mock("@/server/features/branches", () => ({
  branch: vi.fn(async () => ({ id: "br_flagship", timeZone: "UTC", currency: "INR" })),
}));

import { Problem } from "@/server/api/problem";
import { audit } from "@/server/services/audit";
import { makeContext } from "@/server/api/context";
import { addDays, gymDay } from "@/server/domain/dates";
import { membershipRoutes } from "@/server/features/memberships";

const today = gymDay("UTC");

async function cancel(startDate: string, effectiveDate: string, reason: unknown = "Moving cities") {
  const calls: string[] = [];
  const db = {
    one: vi.fn(async (sql: string) => {
      calls.push(sql);
      if (sql.includes("FROM forge.memberships WHERE id=$1"))
        return {
          id: "ms_1",
          member_id: "mem_1",
          plan_version_id: "pv_1",
          start_date: startDate,
          end_date: addDays(startDate, 29),
          status: startDate > today ? "scheduled" : "active",
          cancel_effective_date: null,
        };
      if (sql.includes("forge.cancel_membership")) return { end_date: today };
      return null;
    }),
    rows: vi.fn(async (sql: string) => {
      calls.push(sql);
      return [];
    }),
    transaction: async <T>(fn: () => Promise<T>) => fn(),
  };
  const request = new NextRequest("http://localhost/api/v1/memberships/ms_1/cancel", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ effectiveDate, reason }),
  });
  const context = makeContext(request, db as never, { id: "ms_1" });
  context.session = { id: "sess_1", userId: "usr_1", role: "manager", branchId: "br_flagship" } as never;
  const handler = membershipRoutes.find((route) => route.path === "/memberships/{id}/cancel")!.handler;
  try {
    await handler(context);
    return { cancelled: calls.some((sql) => sql.includes("forge.cancel_membership")) };
  } catch (error) {
    return { error: error as Problem, cancelled: calls.some((sql) => sql.includes("forge.cancel_membership")) };
  }
}

describe("POST /memberships/{id}/cancel effective date", () => {
  it("rejects a backdated date before the membership start", async () => {
    const result = await cancel(addDays(today, -10), addDays(today, -11));
    expect(result.error?.message).toBe("effectiveDate cannot be backdated before the membership start date.");
    expect(result.cancelled).toBe(false);
  });

  it("allows backdating within the membership", async () => {
    expect(await cancel(addDays(today, -10), addDays(today, -3))).toEqual({ cancelled: true });
  });

  it("allows cancelling a not-yet-started membership today", async () => {
    expect(await cancel(addDays(today, 5), today)).toEqual({ cancelled: true });
  });
});

describe("POST /memberships/{id}/cancel reason (owner decision: required)", () => {
  it.each([undefined, null, "", "   ", "x".repeat(301)])(
    "refuses a missing or oversized reason: %j",
    async (reason) => {
      const result = await cancel(addDays(today, -10), today, reason ?? null);
      expect(result.error?.message).toBe("reason is required and must be at most 300 characters.");
      expect(result.cancelled).toBe(false);
    },
  );

  it.each([
    ["immediately", today],
    ["on a later date", addDays(today, 5)],
  ])("records the trimmed reason on the audit row when cancelling %s", async (_when, effective) => {
    vi.mocked(audit).mockClear();
    await cancel(addDays(today, -10), effective, "  Moving cities  ");
    expect(vi.mocked(audit).mock.calls.at(-1)?.slice(1)).toEqual([
      "membership.cancel",
      "membership",
      "ms_1",
      { reason: "Moving cities" },
    ]);
  });
});
