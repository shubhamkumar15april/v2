// F-08 (docs/audit/FINDINGS.md): GET /expenses returns the net total of every expense matching the filter, not just
// the expenses on the returned page.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { makeContext } from "@/server/api/context";
import { operationRoutes } from "@/server/features/operations";

type Row = { id: string; amountMinor: number; expenseDate: string; createdAt: string };

function row(id: string, amountMinor: number, day: string): Row {
  return { id, amountMinor, expenseDate: day, createdAt: `${day}T10:00:00.000Z` };
}

async function list(query: string, pageRows: Row[], filterTotal: string) {
  const sql: Array<{ text: string; values: unknown[] }> = [];
  const db = {
    rows: vi.fn(async (text: string, values: unknown[]) => {
      sql.push({ text, values });
      return pageRows;
    }),
    one: vi.fn(async (text: string, values: unknown[]) => {
      sql.push({ text, values });
      return text.includes("sum(amount_minor)") ? { total: filterTotal } : undefined;
    }),
    transaction: async <T>(fn: () => Promise<T>) => fn(),
  };
  const context = makeContext(new NextRequest(`http://localhost/api/v1/expenses${query}`), db as never, {});
  context.session = { id: "sess_1", userId: "usr_1", role: "owner", branchId: "br_1" } as never;
  const route = operationRoutes.find((r) => r.method === "GET" && r.path === "/expenses")!;
  const body = (await route.handler(context)) as { netTotalMinor: number; nextCursor: string | null };
  return { body, sums: sql.filter((q) => q.text.includes("sum(amount_minor)")) };
}

describe("GET /expenses net total (F-08)", () => {
  const originalSecret = process.env.FORGE_APP_SECRET;
  beforeEach(() => {
    process.env.FORGE_APP_SECRET = Buffer.alloc(32, 7).toString("base64url");
  });
  afterEach(() => {
    if (originalSecret === undefined) delete process.env.FORGE_APP_SECRET;
    else process.env.FORGE_APP_SECRET = originalSecret;
  });

  it("sums the whole filter when there are more pages", async () => {
    // limit=2 reads three rows: two for the page and one that proves a next page exists.
    const rows = [row("exp_3", 700, "2026-03-03"), row("exp_2", 2500, "2026-03-02"), row("exp_1", 1000, "2026-03-01")];
    const { body, sums } = await list("?limit=2&category=Utilities", rows, "4200");
    expect(body.nextCursor).not.toBeNull();
    expect(body.netTotalMinor).toBe(4200);
    expect(sums).toHaveLength(1);
    expect(sums[0]?.values).toEqual(["br_1", null, null, "Utilities", null]);
  });

  it("uses the page itself when it is the whole result", async () => {
    const { body, sums } = await list(
      "?limit=5",
      [row("exp_2", 2500, "2026-03-02"), row("exp_1", 1000, "2026-03-01")],
      "0",
    );
    expect(body.nextCursor).toBeNull();
    expect(body.netTotalMinor).toBe(3500);
    expect(sums).toHaveLength(0);
  });
});
