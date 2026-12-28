import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/services/audit", () => ({ audit: vi.fn(async () => undefined) }));

import { Problem } from "@/server/domain/problem";
import { makeContext } from "@/server/api/context";
import { billingRoutes } from "@/server/features/billing";

function fakeDb() {
  const updates: unknown[][] = [];
  const db = {
    one: vi.fn(async () => null),
    rows: vi.fn(async (sql: string, values?: unknown[]) => {
      if (sql.includes('i.total_minor AS "totalMinor"'))
        return [
          {
            id: "inv_1",
            number: "INV-2026-000001",
            memberId: "mem_1",
            currency: "INR",
            status: "open",
            version: 3,
            dueDate: "2026-12-28",
            totalMinor: "5000",
            allocatedMinor: "0",
          },
        ];
      if (sql.startsWith("UPDATE forge.invoices")) updates.push(values ?? []);
      return [{ id: "inv_1" }];
    }),
    transaction: async <T>(fn: () => Promise<T>) => fn(),
  };
  return { db, updates };
}

async function voidInvoice(ifMatch?: string) {
  const { db, updates } = fakeDb();
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (ifMatch) headers["if-match"] = ifMatch;
  const request = new NextRequest("http://localhost/api/v1/invoices/inv_1/void", {
    method: "POST",
    headers,
    body: JSON.stringify({ reason: "duplicate" }),
  });
  const context = makeContext(request, db as never, { id: "inv_1" });
  context.session = { id: "sess_1", userId: "usr_1", role: "manager", branchId: "br_flagship" } as never;
  const handler = billingRoutes.find((route) => route.path === "/invoices/{id}/void")!.handler;
  try {
    return { result: await handler(context), updates };
  } catch (error) {
    return { error: error as Problem, updates };
  }
}

describe("POST /invoices/{id}/void", () => {
  it("requires If-Match", async () => {
    const { error, updates } = await voidInvoice();
    expect(error?.status).toBe(428);
    expect(updates).toEqual([]);
  });

  it("rejects a stale version", async () => {
    const { error, updates } = await voidInvoice('"2"');
    expect(error?.status).toBe(412);
    expect(updates).toEqual([]);
  });

  it("voids with the current version", async () => {
    const { result, updates } = await voidInvoice('"3"');
    expect(result).toMatchObject({ id: "inv_1", status: "void", voidReason: "duplicate" });
    expect(updates).toHaveLength(1);
  });
});
