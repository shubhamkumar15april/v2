// GET /integrations/biometrics/mappings and GET /maintenance page with signed keyset cursors
// (docs/architecture/loading-strategy.md). The SQL order is checked against PostgreSQL by the .NET integration tests.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/services/branches", () => ({
  branch: vi.fn(async () => ({ id: "br_1", timeZone: "Asia/Kolkata", currency: "INR" })),
  branchProjection: "b.id,b.name",
  defaultPolicies: {},
}));

import { makeContext, type Route } from "@/server/api/context";
import { Problem } from "@/server/domain/problem";
import { biometricRoutes } from "@/server/features/biometrics";
import { operationRoutes } from "@/server/features/operations";

interface Page {
  items: { id: string }[];
  nextCursor: string | null;
}

async function get(routes: Route[], path: string, query: string, rows: unknown[]) {
  const calls: { sql: string; values: unknown[] }[] = [];
  const db = {
    rows: vi.fn(async (sql: string, values: unknown[]) => {
      calls.push({ sql, values });
      return [...rows];
    }),
  };
  const context = makeContext(new NextRequest(`http://localhost/api/v1${path}${query}`), db as never, {});
  context.session = { id: "sess_1", userId: "usr_1", role: "owner", branchId: "br_1" } as never;
  const route = routes.find((r) => r.method === "GET" && r.path === path)!;
  return { page: (await route.handler(context)) as Page, values: calls[0]?.values, sql: calls[0]?.sql ?? "" };
}

const mapping = (id: string) => ({ id, updatedAt: new Date("2026-12-01T10:00:00.123Z") });
const task = (id: string, status: string) => ({ id, status, dueOn: "2026-12-05" });
const originalSecret = process.env.FORGE_APP_SECRET;

beforeEach(() => {
  process.env.FORGE_APP_SECRET = Buffer.alloc(32, 7).toString("base64url");
});
afterEach(() => {
  if (originalSecret === undefined) delete process.env.FORGE_APP_SECRET;
  else process.env.FORGE_APP_SECRET = originalSecret;
});

describe("GET /integrations/biometrics/mappings", () => {
  const path = "/integrations/biometrics/mappings";

  it("filters and searches on the server, one row beyond the page to know if there is more", async () => {
    const { page, values } = await get(biometricRoutes, path, "?status=failed&q=as_ha&limit=2", [
      mapping("a"),
      mapping("b"),
      mapping("c"),
    ]);
    expect(values).toEqual(["br_1", expect.any(String), null, null, "failed", "%as\\_ha%", null, null, 3]);
    expect(page.items.map((i) => i.id)).toEqual(["a", "b"]);
    expect(page.nextCursor).not.toBeNull();
  });

  it("continues after the last row and refuses the cursor under another filter", async () => {
    const first = await get(biometricRoutes, path, "?limit=1", [mapping("a"), mapping("b")]);
    const cursor = encodeURIComponent(first.page.nextCursor!);
    const second = await get(biometricRoutes, path, `?limit=1&cursor=${cursor}`, [mapping("b")]);
    expect(second.values?.slice(6)).toEqual(["2026-12-01T10:00:00.123Z", "a", 2]);
    expect(second.page.nextCursor).toBeNull();
    await expect(get(biometricRoutes, path, `?limit=1&status=failed&cursor=${cursor}`, [])).rejects.toBeInstanceOf(
      Problem,
    );
  });

  it("defaults to 50 rows and refuses an unknown status", async () => {
    const { values } = await get(biometricRoutes, path, "", []);
    expect(values?.at(-1)).toBe(51);
    await expect(get(biometricRoutes, path, "?status=broken", [])).rejects.toThrow("Invalid status.");
  });
});

describe("GET /maintenance", () => {
  it("lists unfinished tasks first and continues from the cursor", async () => {
    const first = await get(operationRoutes, "/maintenance", "?limit=1", [task("t1", "open"), task("t2", "done")]);
    expect(first.sql).toContain("ORDER BY status='done',due_on,id");
    expect(first.page.items.map((i) => i.id)).toEqual(["t1"]);
    const cursor = encodeURIComponent(first.page.nextCursor!);
    const second = await get(operationRoutes, "/maintenance", `?limit=1&cursor=${cursor}`, [task("t2", "done")]);
    expect(second.values?.slice(2)).toEqual([false, "2026-12-05", "t1", 2]);
    expect(second.page.nextCursor).toBeNull();
  });
});
