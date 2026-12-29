// F-20 (docs/audit/FINDINGS.md): POST /members and POST /expenses accept an optional Idempotency-Key, so a
// retried submit replays the first result instead of writing a second member or expense. F-07 adds stock movements.
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/services/audit", () => ({ audit: vi.fn(async () => undefined) }));
const idempotent = vi.hoisted(() =>
  vi.fn(async (_context: unknown, _input: unknown, action: () => Promise<{ body: unknown; status: number }>) => {
    const result = await action();
    return new Response(JSON.stringify(result.body), { status: result.status });
  }),
);
vi.mock("@/server/services/idempotency", () => ({ idempotent }));
vi.mock("@/server/services/branches", () => ({
  branch: vi.fn(async () => ({ id: "br_1", timeZone: "UTC", currency: "INR", defaultCountryCode: "+91" })),
  branchProjection: "b.id,b.name",
  defaultPolicies: {},
}));

import { makeContext, type Route } from "@/server/api/context";
import { memberRoutes } from "@/server/features/members";
import { operationRoutes } from "@/server/features/operations";

function fakeDb() {
  const sql: string[] = [];
  const answer = (text: string) => {
    sql.push(text);
    if (text.includes("member_sequences")) return { last_number: 7 };
    if (text.includes("FROM forge.inventory_items")) return { id: "inv_1", reorder_threshold: 2 };
    if (text.includes("sum(delta)")) return { item_id: "inv_1", qty: "5" };
    return undefined;
  };
  return {
    sql,
    db: {
      one: vi.fn(async (text: string) => answer(text)),
      rows: vi.fn(async (text: string) => {
        const result = answer(text);
        return result ? [result] : [];
      }),
      transaction: async <T>(fn: () => Promise<T>) => fn(),
    },
  };
}

async function post(
  routes: Route[],
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
  target: { path: string; params: Record<string, string> } = { path, params: {} },
) {
  const { db, sql } = fakeDb();
  const request = new NextRequest(`http://localhost/api/v1${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const context = makeContext(request, db as never, target.params);
  context.session = { id: "sess_1", userId: "usr_1", role: "owner", branchId: "br_1" } as never;
  const route = routes.find((r) => r.method === "POST" && r.path === target.path)!;
  const response = (await route.handler(context)) as Response;
  return { response, sql };
}

const member = { firstName: "Retry", lastName: "Once", phone: "+919876500001", email: "retry@example.com" };
const expense = { category: "Rent", amountMinor: 500, supplier: "Landlord" };

describe("POST /members (F-20)", () => {
  it("goes through the idempotency store when a key is sent and keeps the ETag and Location", async () => {
    idempotent.mockClear();
    const { response, sql } = await post(memberRoutes, "/members", member, { "Idempotency-Key": "k1" });
    expect(idempotent).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(201);
    const body = (await response.json()) as { id: string; memberCode: string; version: number };
    expect(body.memberCode).toBe("M-000007");
    expect(response.headers.get("ETag")).toBe(`"${body.version}"`);
    expect(response.headers.get("Location")).toBe(`/api/v1/members/${body.id}`);
    expect(sql.filter((text) => text.includes("member_sequences"))).toHaveLength(1);
  });

  it("creates directly without a key, as before", async () => {
    idempotent.mockClear();
    const { response } = await post(memberRoutes, "/members", member);
    expect(idempotent).not.toHaveBeenCalled();
    expect(response.status).toBe(201);
  });
});

describe("POST /expenses (F-20)", () => {
  it("goes through the idempotency store when a key is sent", async () => {
    idempotent.mockClear();
    const { response, sql } = await post(operationRoutes, "/expenses", expense, { "Idempotency-Key": "k2" });
    expect(idempotent).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(201);
    expect(sql.filter((text) => text.includes("expenses"))).toHaveLength(1);
  });

  it("records directly without a key, as before", async () => {
    idempotent.mockClear();
    const { response } = await post(operationRoutes, "/expenses", expense);
    expect(idempotent).not.toHaveBeenCalled();
    expect(response.status).toBe(201);
  });
});

describe("POST /inventory/{id}/movements (F-07)", () => {
  const movement = { delta: 3, reason: "purchase" };
  const target = { path: "/inventory/{id}/movements", params: { id: "inv_1" } };

  it("goes through the idempotency store when a key is sent", async () => {
    idempotent.mockClear();
    const { response, sql } = await post(
      operationRoutes,
      "/inventory/inv_1/movements",
      movement,
      { "Idempotency-Key": "k3" },
      target,
    );
    expect(idempotent).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ itemId: "inv_1", onHand: 8, status: "ok" });
    expect(sql.filter((text) => text.includes("inventory_movements") && text.includes("INSERT"))).toHaveLength(1);
  });

  it("records directly without a key, as before", async () => {
    idempotent.mockClear();
    const { response } = await post(operationRoutes, "/inventory/inv_1/movements", movement, {}, target);
    expect(idempotent).not.toHaveBeenCalled();
    expect(response.status).toBe(201);
    expect(response.headers.get("Location")).toBe("/api/v1/inventory");
  });
});
