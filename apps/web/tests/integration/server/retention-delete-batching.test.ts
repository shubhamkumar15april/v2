import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/features/identity/mfa", () => ({ verifyOwnerStepUp: vi.fn(async () => undefined) }));
vi.mock("@/server/services/branches", () => ({
  branch: vi.fn(async () => ({ id: "br_flagship", name: "Forge Flagship", timeZone: "Asia/Kolkata" })),
  branchProjection: "b.id,b.name",
  defaultPolicies: {},
}));

import { makeContext } from "@/server/api/context";
import { privacyRoutes } from "@/server/features/privacy";

const WIPED = Array.from({ length: 250 }, (_, i) => ({ member_id: `mem_${i}`, count: (i % 3) + 1 }));

function fakeDb(wiped: typeof WIPED) {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  const db = {
    transaction: async <T>(fn: () => Promise<T>) => fn(),
    one: vi.fn(async (sql: string, values: unknown[] = []) => {
      calls.push({ sql, values });
      return undefined;
    }),
    rows: vi.fn(async (sql: string, values: unknown[] = []) => {
      calls.push({ sql, values });
      if (sql.includes("UPDATE forge.assessments")) return wiped;
      return [];
    }),
  };
  return { db, calls };
}

function context(db: unknown, memberIds: string[]) {
  const req = new NextRequest("http://127.0.0.1:3000/api/v1/retention/confirm-delete", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ memberIds, currentPassword: "pw" }),
  });
  const ctx = makeContext(req, db as never, {});
  ctx.session = {
    id: "sess_1",
    userId: "usr_owner",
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

const confirmDelete = privacyRoutes.find((r) => r.method === "POST" && r.path === "/retention/confirm-delete")!.handler;

describe("retention confirm-delete batching (AR-05)", () => {
  it("writes every tombstone and every audit row in one statement each", async () => {
    const { db, calls } = fakeDb(WIPED);
    const result = await confirmDelete(
      context(
        db,
        WIPED.map((w) => w.member_id),
      ),
    );

    expect(result).toEqual({ wipedAssessmentCount: WIPED.reduce((sum, w) => sum + w.count, 0) });

    const tombstones = calls.filter((c) => c.sql.includes("forge.privacy_action_tombstones"));
    expect(tombstones).toHaveLength(1);
    expect(tombstones[0]!.sql).toContain("'retention_wipe_assessments'");
    expect(tombstones[0]!.sql).toContain("'retention_3y_policy'");
    const [branchId, at, createdBy, ids, members] = tombstones[0]!.values as [string, Date, string, string[], string[]];
    expect(branchId).toBe("br_flagship");
    expect(at).toBeInstanceOf(Date);
    expect(createdBy).toBe("usr_owner");
    expect(members).toEqual(WIPED.map((w) => w.member_id));
    expect(new Set(ids).size).toBe(WIPED.length);
    expect(ids.every((v) => v.startsWith("tmb_"))).toBe(true);

    const audits = calls.filter((c) => c.sql.includes("forge.audit_events"));
    expect(audits).toHaveLength(1);
    const values = audits[0]!.values;
    expect(values.slice(1, 6)).toEqual([
      "usr_owner",
      "owner",
      "retention.assessments_deleted",
      "member",
      "br_flagship",
    ]);
    expect(values[9]).toEqual(WIPED.map((w) => w.member_id));
    expect((values[10] as string[]).map((m) => JSON.parse(m))).toEqual(WIPED.map((w) => ({ wipedCount: w.count })));
  });

  it("writes no tombstone or audit row when nothing was wiped", async () => {
    const { db, calls } = fakeDb([]);
    const result = await confirmDelete(context(db, ["mem_held"]));
    expect(result).toEqual({ wipedAssessmentCount: 0 });
    expect(calls.some((c) => c.sql.includes("privacy_action_tombstones"))).toBe(false);
    expect(calls.some((c) => c.sql.includes("audit_events"))).toBe(false);
  });
});
