import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/services/audit", () => ({ audit: vi.fn(async () => undefined) }));

const branch = { id: "br_1", name: "Main", timeZone: "Asia/Kolkata", currency: "INR", defaultCountryCode: "+91" };

/** A branch with one check-in today, on a database with or without the attendance_checkouts table. */
function database(applied: boolean) {
  const statements: string[] = [];
  const answer = (sql: string): Record<string, unknown>[] => {
    statements.push(sql);
    if (sql.includes("to_regclass('forge.attendance_checkouts')")) return [{ ready: applied }];
    if (sql.includes("attendance_checkouts") && !applied) throw new Error("relation does not exist");
    if (sql.includes("FROM forge.attendance WHERE id"))
      return [{ id: "at_1", member_id: "mem_1", checked_in_at: new Date(0) }];
    if (sql.includes("AS inside")) return [{ checkedIn: 1, inside: 1 }];
    if (sql.includes("FROM forge.branches")) return [branch];
    if (sql.includes("FROM forge.attendance a")) return [{ id: "at_1", checkedInAt: "2026-12-24T05:00:00.000Z" }];
    return [];
  };
  const db = {
    one: async (sql: string) => answer(sql)[0] ?? null,
    rows: async (sql: string) => answer(sql),
    transaction: async <T>(work: () => Promise<T>) => work(),
  };
  return { db, statements };
}

async function call(db: unknown, method: string, path: string, params: Record<string, string> = {}) {
  const { makeContext } = await import("@/server/api/context");
  const { classRoutes } = await import("@/server/features/classes");
  const { frontDeskRoutes } = await import("@/server/features/frontdesk");
  const routes = [...classRoutes, ...frontDeskRoutes];
  const context = makeContext(new NextRequest("http://localhost/api/v1/attendance", { method }), db as never, params);
  context.session = { id: "s", userId: "u", role: "owner", branchId: "br_1" } as never;
  return (await routes.find((r) => r.method === method && r.path === path)!.handler(context)) as {
    items: unknown[];
    occupancy: { inside: number } | null;
  };
}

describe("attendance on a database that cannot record check-outs yet", () => {
  // The answer "applied" is remembered per process, so each case starts with fresh modules.
  beforeEach(() => vi.resetModules());

  it("still returns the log, with nobody claimed to be inside", async () => {
    const { db } = database(false);
    const page = await call(db, "GET", "/attendance");
    expect(page.items).toHaveLength(1);
    expect(page.occupancy).toBeNull();
  });

  it("refuses a check-out with the reason", async () => {
    const { db } = database(false);
    await expect(call(db, "POST", "/check-ins/{id}/check-out", { id: "at_1" })).rejects.toThrow(
      "Check-out needs the latest database update first.",
    );
  });

  it("returns who is inside once the update is applied, and asks for the table only once", async () => {
    const { db, statements } = database(true);
    expect((await call(db, "GET", "/attendance")).occupancy).toMatchObject({ inside: 1 });
    await call(db, "GET", "/attendance");
    expect(statements.filter((sql) => sql.includes("to_regclass"))).toHaveLength(1);
  });
});
