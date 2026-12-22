// F-16 (docs/audit/FINDINGS.md, owner decision): the lead funnel report counts only leads created and activities
// logged inside its From–To window (branch-local days), like the other reports.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/services/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/server/features/branches", () => ({
  branch: vi.fn(async () => ({ id: "br_1", timeZone: "Asia/Kolkata", currency: "INR", defaultCountryCode: "+91" })),
  branchProjection: "b.id,b.name",
  defaultPolicies: {},
}));

import { makeContext } from "@/server/api/context";
import { reportRoutes } from "@/server/features/reports";

describe("GET /reports/lead_funnel (F-16)", () => {
  const originalSecret = process.env.FORGE_APP_SECRET;
  beforeEach(() => {
    process.env.FORGE_APP_SECRET = Buffer.alloc(32, 7).toString("base64url");
  });
  afterEach(() => {
    if (originalSecret === undefined) delete process.env.FORGE_APP_SECRET;
    else process.env.FORGE_APP_SECRET = originalSecret;
  });

  it("filters leads and activities by the window in the branch time zone", async () => {
    const calls: Array<{ text: string; values: unknown[] }> = [];
    const db = {
      one: vi.fn(async (text: string, values: unknown[]) => {
        calls.push({ text, values });
        return text.includes("lead_activities") ? { count: 2 } : { response: "{}", count: 0 };
      }),
      rows: vi.fn(async () => []),
      transaction: async <T>(fn: () => Promise<T>) => fn(),
    };
    const request = new NextRequest("http://localhost/api/v1/reports/lead_funnel?from=2026-03-01&to=2026-03-31");
    const context = makeContext(request, db as never, { name: "lead_funnel" });
    context.session = { id: "s", userId: "usr_1", role: "owner", branchId: "br_1" } as never;
    const route = reportRoutes.find((r) => r.method === "GET" && r.path === "/reports/{name}")!;
    await route.handler(context);

    const activities = calls.find((c) => c.text.includes("lead_activities"))!;
    expect(activities.text).toContain("occurred_at >= ($2::timestamp AT TIME ZONE $4)");
    expect(activities.values).toEqual(["br_1", "2026-03-01", "2026-03-31", "Asia/Kolkata"]);
    const stages = calls.find((c) => c.text.includes("FROM forge.leads"))!;
    expect(stages.text).toContain("created_at >= ($2::timestamp AT TIME ZONE $4)");
    expect(stages.values.slice(0, 4)).toEqual(["br_1", "2026-03-01", "2026-03-31", "Asia/Kolkata"]);
  });
});
