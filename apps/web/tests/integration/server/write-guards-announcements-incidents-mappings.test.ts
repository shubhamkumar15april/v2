import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/services/audit", () => ({ audit: vi.fn(async () => undefined), systemUserPrefix: "system:" }));
vi.mock("@/server/services/branches", () => ({
  branch: vi.fn(async () => ({ id: "br_flagship", name: "Forge Flagship", timeZone: "UTC", currency: "INR" })),
  branchProjection: "b.id,b.name",
  defaultPolicies: {},
}));
vi.mock("@/server/services/member-records", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/services/member-records")>()),
  member: vi.fn(async (_context: unknown, memberId: string) => ({ id: memberId, status: "active" })),
  memberAccess: vi.fn(async () => "active"),
}));
vi.mock("@/server/services/membership-lifecycle", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/services/membership-lifecycle")>()),
  reconcileMember: vi.fn(async () => undefined),
}));

import { makeContext, type Route } from "@/server/api/context";
import { Problem } from "@/server/domain/problem";
import { biometricPunchRoutes } from "@/server/features/biometric-punches";
import { privacyRoutes } from "@/server/features/privacy";

type Call = { sql: string; values: unknown[]; inTransaction: boolean };

function fakeDb(answer: (sql: string) => unknown) {
  const calls: Call[] = [];
  let inTransaction = false;
  const record = (sql: string, values: unknown[] = []) => {
    calls.push({ sql, values, inTransaction });
    return answer(sql);
  };
  const db = {
    one: vi.fn(async (sql: string, values?: unknown[]) => record(sql, values)),
    rows: vi.fn(async (sql: string, values?: unknown[]) => {
      const result = record(sql, values);
      return Array.isArray(result) ? result : [];
    }),
    transaction: async <T>(fn: () => Promise<T>) => {
      inTransaction = true;
      try {
        return await fn();
      } finally {
        inTransaction = false;
      }
    },
  };
  return { db, calls };
}

async function call(
  routes: Route[],
  method: string,
  path: string,
  url: string,
  db: unknown,
  params: Record<string, string>,
  body: unknown,
  headers: Record<string, string> = {},
) {
  const request = new NextRequest(`http://localhost/api/v1${url}`, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const context = makeContext(request, db as never, params);
  context.session = { id: "sess_1", userId: "usr_1", role: "owner", branchId: "br_flagship" } as never;
  const route = routes.find((r) => r.method === method && r.path === path)!;
  try {
    return { result: await route.handler(context) };
  } catch (error) {
    return { error: error as Problem };
  }
}

describe("POST /admin/reconciliation-incidents/{id}/resolve (F-15)", () => {
  const resolve = (exists: boolean) =>
    fakeDb((sql) =>
      sql.startsWith("SELECT 1 FROM forge.reconciliation_incidents") && exists ? { "?column?": 1 } : undefined,
    );

  it("refuses to resolve an incident twice", async () => {
    const { db, calls } = resolve(true);
    const { error } = await call(
      privacyRoutes,
      "POST",
      "/admin/reconciliation-incidents/{id}/resolve",
      "/admin/reconciliation-incidents/ri_1/resolve",
      db,
      { id: "ri_1" },
      { resolutionNote: "Overwrite" },
    );
    expect(error?.status).toBe(409);
    expect(error?.message).toBe("Incident is already resolved.");
    expect(calls[0]!.sql).toContain("AND status='open'");
  });

  it("keeps 404 for an unknown incident", async () => {
    const { db } = resolve(false);
    const { error } = await call(
      privacyRoutes,
      "POST",
      "/admin/reconciliation-incidents/{id}/resolve",
      "/admin/reconciliation-incidents/ri_none/resolve",
      db,
      { id: "ri_none" },
      { resolutionNote: "ok" },
    );
    expect(error?.status).toBe(404);
    expect(error?.message).toBe("Incident not found.");
  });
});

describe("POST /integrations/biometrics/punches/{id}/resolve with memberId (F-11)", () => {
  it("resets the re-pointed mapping and resyncs the new member after commit", async () => {
    const { db, calls } = fakeDb((sql) =>
      sql.includes("FROM forge.biometric_punch_events")
        ? {
            id: "bpe_1",
            device_serial: "DEV1",
            external_user_id: "U9",
            punch_at: new Date(),
            member_id: null,
            ingest_status: "unmapped",
            attendance_id: null,
          }
        : undefined,
    );
    const { result, error } = await call(
      biometricPunchRoutes,
      "POST",
      "/integrations/biometrics/punches/{id}/resolve",
      "/integrations/biometrics/punches/bpe_1/resolve",
      db,
      { id: "bpe_1" },
      { action: "assign_and_admit", memberId: "mem_new" },
    );
    expect(error).toBeUndefined();
    expect(result).toMatchObject({ ingestStatus: "resolved", memberId: "mem_new" });

    const upsert = calls.find((c) => c.sql.includes("INSERT INTO forge.biometric_member_mappings"))!;
    expect(upsert.sql).toContain("ELSE 'pending' END");
    expect(upsert.sql).toContain("access_from = CASE WHEN mp.member_id = excluded.member_id THEN mp.access_from END");
    expect(upsert.sql).toContain("access_to = CASE WHEN mp.member_id = excluded.member_id THEN mp.access_to END");

    const resync = calls.find((c) => c.sql.includes("FROM forge.biometric_connectors"));
    expect(resync?.inTransaction).toBe(false);
  });
});
