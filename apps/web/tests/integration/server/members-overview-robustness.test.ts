import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { syncBioMock, auditMock } = vi.hoisted(() => ({
  syncBioMock: vi.fn(async () => undefined),
  auditMock: vi.fn(async () => undefined),
}));

vi.mock("@/server/services/door-access", () => ({
  syncMemberDoorAccess: syncBioMock,
  removeDoorUsers: vi.fn(async () => undefined),
  queueDoorRemovals: vi.fn(async () => undefined),
}));

vi.mock("@/server/services/audit", () => ({
  audit: auditMock,
}));

vi.mock("@/server/services/branches", async () => {
  return {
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
    branchProfileProjection: "b.address",
    branchProfile: vi.fn(async () => ({ address: null, upiVpa: null, upiPayeeName: null })),
    defaultPolicies: {},
  };
});

import { makeContext } from "@/server/api/context";
import { adminRoutes } from "@/server/features/admin";
import { memberPrivacyRoutes } from "@/server/features/member-privacy";
import { memberRoutes } from "@/server/features/members";
import { optionalEmail } from "@/server/services/member-records";

function routeHandler(routes: typeof memberRoutes, method: string, path: string) {
  const found = routes.find((r) => r.method === method && r.path === path);
  if (!found) throw new Error(`Route not found: ${method} ${path}`);
  return found.handler;
}

function makeFakeDb() {
  const queries: Array<{ sql: string; values?: unknown[] }> = [];
  const oneFn = vi.fn(async (sql: string, values?: unknown[]) => {
    queries.push({ sql, values });
    if (sql.includes("INSERT INTO forge.member_sequences")) {
      return { last_number: 42 };
    }
    if (sql.includes("FROM forge.members m WHERE m.id=$1")) {
      return {
        id: "mem_1",
        branchId: "br_flagship",
        memberCode: "M-000042",
        firstName: "Aarav",
        lastName: "Sharma",
        phone: "+919876543210",
        email: "old@example.com",
        notes: "Old note",
        status: "active",
        version: 3,
        createdAt: new Date("2026-12-01T00:00:00Z"),
        allowDuplicatePhone: true,
        duplicatePhoneReason: "Family plan",
      };
    }
    if (sql.includes('AS "openInvoicesCount"')) {
      return {
        checkInsToday: 12,
        distinctCheckInsToday: 11,
        activeMembers: 120,
        frozenMembers: 4,
        classesToday: 3,
        unassignedClassesTodayCount: 1,
        outstandingMinor: 50000,
        openInvoicesCount: 25,
        renewalsDueCount: 14,
        plansCount: 5,
        overdueMaintenanceCount: 1,
        followUpsDueTodayCount: 3,
        totalBranches: 2,
      };
    }
    return null;
  });
  const rowsFn = vi.fn(async (sql: string, values?: unknown[]) => {
    queries.push({ sql, values });
    return [];
  });
  const db = {
    one: oneFn,
    rows: rowsFn,
    transaction: async <T>(fn: () => Promise<T>) => fn(),
  };
  return { db, queries };
}

function authedContext(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string; role?: "owner" | "reception" } = {},
  dbObj = makeFakeDb().db,
  params: Record<string, string> = {},
) {
  const { role, ...reqInit } = init;
  const req = new NextRequest(url, reqInit);
  const ctx = makeContext(req, dbObj as never, params);
  ctx.session = {
    id: "sess_1",
    userId: "usr_1",
    role: role ?? "owner",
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

describe("Member & Overview API robustness", () => {
  beforeEach(() => {
    syncBioMock.mockClear();
    auditMock.mockClear();
  });

  it("validates and normalizes member email cleanly", () => {
    expect(optionalEmail(undefined)).toBeNull();
    expect(optionalEmail("   ")).toBeNull();
    expect(optionalEmail("Alice.Member@Example.COM")).toBe("alice.member@example.com");
    expect(() => optionalEmail("not-an-email")).toThrow();
  });

  it("rejects unknown status filters, bad trainerId length, and unexpected query parameters on /members", async () => {
    const listMembers = routeHandler(memberRoutes, "GET", "/members");
    await expect(listMembers(authedContext("http://127.0.0.1:3000/api/v1/members?status=bogus"))).rejects.toMatchObject(
      {
        status: 422,
      },
    );
    await expect(listMembers(authedContext("http://127.0.0.1:3000/api/v1/members?foo=bar"))).rejects.toMatchObject({
      status: 400,
    });
    await expect(
      listMembers(authedContext(`http://127.0.0.1:3000/api/v1/members?trainerId=${"x".repeat(65)}`)),
    ).rejects.toMatchObject({
      status: 422,
    });

    const { db } = makeFakeDb();
    const res = await listMembers(authedContext("http://127.0.0.1:3000/api/v1/members?status=active&limit=10", {}, db));
    expect(res).toEqual({ items: [], nextCursor: null });
  });

  it("requires valid If-Match, supports clearing nullable fields via PATCH, clears stale duplicate reason, and triggers biometric sync on name edits", async () => {
    const patchMember = routeHandler(memberRoutes, "PATCH", "/members/{id}");
    const { db, queries } = makeFakeDb();

    await expect(
      patchMember(
        authedContext(
          "http://127.0.0.1:3000/api/v1/members/mem_1",
          {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ firstName: "Aarav2" }),
          },
          db,
          { id: "mem_1" },
        ),
      ),
    ).rejects.toMatchObject({ status: 428 });

    const updated = (await patchMember(
      authedContext(
        "http://127.0.0.1:3000/api/v1/members/mem_1",
        {
          method: "PATCH",
          headers: { "content-type": "application/json", "if-match": '"3"' },
          body: JSON.stringify({
            firstName: "Aarav Updated",
            notes: null,
            allowDuplicatePhone: false,
          }),
        },
        db,
        { id: "mem_1" },
      ),
    )) as Record<string, unknown>;

    expect(updated.firstName).toBe("Aarav Updated");
    for (const [cleared, message] of [
      [{ email: null }, "Email is required."],
      [{ phone: "" }, "Mobile number is required."],
    ] as const) {
      await expect(
        patchMember(
          authedContext(
            "http://127.0.0.1:3000/api/v1/members/mem_1",
            {
              method: "PATCH",
              headers: { "content-type": "application/json", "if-match": '"3"' },
              body: JSON.stringify(cleared),
            },
            db,
            { id: "mem_1" },
          ),
        ),
      ).rejects.toThrow(message);
    }
    expect(updated.email).toBe("old@example.com");
    expect(updated.notes).toBeNull();
    expect(updated.allowDuplicatePhone).toBe(false);
    expect(updated.duplicatePhoneReason).toBeNull();
    expect(updated.version).toBe(4);
    expect(syncBioMock).toHaveBeenCalledTimes(1);

    const updateQuery = queries.find((q) => q.sql.includes("UPDATE forge.members SET"));
    expect(updateQuery?.values).toEqual([
      "mem_1",
      "Aarav Updated",
      "Sharma",
      "+919876543210",
      "old@example.com",
      null,
      false,
      null,
    ]);
  });

  it("rejects invalid export format and unknown overview query parameters, and returns enriched overview totals", async () => {
    const exportMember = routeHandler(memberPrivacyRoutes, "GET", "/members/{id}/export");
    const { db } = makeFakeDb();

    await expect(
      exportMember(
        authedContext("http://127.0.0.1:3000/api/v1/members/mem_1/export?format=xml", {}, db, { id: "mem_1" }),
      ),
    ).rejects.toMatchObject({ status: 422 });

    const overview = routeHandler(adminRoutes, "GET", "/overview");
    await expect(
      overview(authedContext("http://127.0.0.1:3000/api/v1/overview?unexpected=1", {}, db)),
    ).rejects.toMatchObject({ status: 400 });

    const data = (await overview(authedContext("http://127.0.0.1:3000/api/v1/overview", {}, db))) as Record<
      string,
      unknown
    >;
    expect(data).toMatchObject({
      branchId: "br_flagship",
      activeMembers: 120,
      frozenMembers: 4,
      openInvoicesCount: 25,
      renewalsDueCount: 14,
      plansCount: 5,
      unassignedClassesTodayCount: 1,
      distinctCheckInsToday: 11,
    });
  });
});
