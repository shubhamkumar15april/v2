import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { auditMock } = vi.hoisted(() => ({ auditMock: vi.fn(async () => undefined) }));
vi.mock("@/server/services/audit", () => ({ audit: auditMock }));
const { stepUpMock } = vi.hoisted(() => ({
  stepUpMock: vi.fn<(context: unknown, input: unknown, scope: string) => Promise<void>>(async () => undefined),
}));
vi.mock("@/server/features/identity/mfa", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/features/identity/mfa")>()),
  verifyOwnerStepUp: stepUpMock,
}));

import { makeContext } from "@/server/api/context";
import type { Problem } from "@/server/domain/problem";
import { adminRoutes } from "@/server/features/admin";
import { branchProfileInput } from "@/server/features/branch-admin";
import { billingRoutes } from "@/server/features/billing";

type Row = Record<string, unknown>;

/** One branch in memory: reads return it, the settings UPDATE changes it. */
function branchDb() {
  const state = {
    branch: {
      id: "br_flagship",
      name: "Forge Flagship",
      timeZone: "Asia/Kolkata",
      currency: "INR",
      defaultCountryCode: "+91",
      financialYearStartMonth: 4,
      isDefault: true,
      version: 2,
    },
    profile: { address: null as string | null, upiVpa: null as string | null, upiPayeeName: null as string | null },
  };
  const updates: unknown[][] = [];
  const schema = { applied: true };
  const otherBranches: string[] = [];
  const db = {
    one: vi.fn(async (sql: string, values: unknown[] = []): Promise<Row | null> => {
      if (sql.includes("lower(name)=lower($1)"))
        return otherBranches.some((name) => name.toLowerCase() === String(values[0]).toLowerCase())
          ? { taken: 1 }
          : null;
      if (sql.includes("? 'upi_vpa'")) return { ready: schema.applied };
      if (sql.includes("'upi_vpa'") && !sql.includes("b.time_zone")) return { ...state.profile };
      if (sql.includes("FROM forge.branches b WHERE b.id=$1")) return { ...state.branch };
      return null;
    }),
    rows: vi.fn(async (sql: string, values: unknown[] = []): Promise<Row[]> => {
      if (sql.includes("UPDATE forge.branches")) {
        updates.push(values);
        state.branch.name = String(values[1]);
        state.profile = {
          address: values[6] as string | null,
          upiVpa: values[7] as string | null,
          upiPayeeName: values[8] as string | null,
        };
        state.branch.version += 1;
        return [];
      }
      if (sql.includes('(b.id=$1) AS "isCurrent"')) {
        return [{ ...state.branch, ...state.profile, isCurrent: true, activeMembers: 0, staffCount: 1 }];
      }
      return [];
    }),
    transaction: async <T>(fn: () => Promise<T>) => fn(),
  };
  return { db, state, updates, schema, otherBranches };
}

function ownerContext(
  db: unknown,
  url: string,
  init: { method?: string; body?: unknown; ifMatch?: string; role?: string } = {},
  params: Record<string, string> = {},
) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (init.ifMatch) headers["if-match"] = init.ifMatch;
  const request = new NextRequest(url, {
    method: init.method ?? "GET",
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const context = makeContext(request, db as never, params);
  context.session = {
    id: "sess_1",
    userId: "usr_1",
    role: init.role ?? "owner",
    branchId: "br_flagship",
  } as never;
  return context;
}

function route(routes: typeof adminRoutes, method: string, path: string) {
  const found = routes.find((r) => r.method === method && r.path === path);
  if (!found) throw new Error(`Route not found: ${method} ${path}`);
  return found.handler;
}

const empty = { address: null, upiVpa: null, upiPayeeName: null };

describe("branchProfileInput (PATCH /settings invoice profile)", () => {
  it("keeps saved values when a field is absent or null, and clears it on a blank string", () => {
    const saved = { address: "12 MG Road", upiVpa: "forge@okaxis", upiPayeeName: "Forge Gym" };
    expect(branchProfileInput({}, saved)).toEqual(saved);
    expect(branchProfileInput({ address: null, upiVpa: null }, saved)).toEqual(saved);
    expect(branchProfileInput({ upiVpa: "  ", upiPayeeName: "" }, saved)).toEqual({
      address: "12 MG Road",
      upiVpa: null,
      upiPayeeName: null,
    });
  });

  it("trims values and accepts common UPI ID shapes", () => {
    expect(branchProfileInput({ upiVpa: " forge.gym-1@okhdfcbank ", address: " Pune " }, empty)).toEqual({
      address: "Pune",
      upiVpa: "forge.gym-1@okhdfcbank",
      upiPayeeName: null,
    });
    expect(branchProfileInput({ upiVpa: "9876543210@ybl" }, empty).upiVpa).toBe("9876543210@ybl");
  });

  it.each(["forge", "forge@", "@okaxis", "forge@1bank", "for ge@okaxis", "forge@ok axis", "-forge@okaxis"])(
    "rejects %j as an invalid UPI ID",
    (upiVpa) => {
      expect(() => branchProfileInput({ upiVpa }, empty)).toThrow("Invalid UPI ID.");
    },
  );

  it("checks lengths and types with the shared input messages, address first", () => {
    expect(() => branchProfileInput({ address: "x".repeat(501), upiVpa: "bad" }, empty)).toThrow(
      "address is required and must be at most 500 characters.",
    );
    expect(() => branchProfileInput({ upiPayeeName: "x".repeat(101) }, empty)).toThrow(
      "upiPayeeName is required and must be at most 100 characters.",
    );
    expect(() => branchProfileInput({ upiVpa: 42 }, empty)).toThrow(
      "upiVpa is required and must be at most 255 characters.",
    );
  });
});

describe("Branch invoice profile through the BFF", () => {
  beforeEach(() => {
    auditMock.mockClear();
    stepUpMock.mockReset();
  });

  const save = (db: unknown, body: Row, ifMatch = '"2"') =>
    route(
      adminRoutes,
      "PATCH",
      "/settings",
    )(ownerContext(db, "http://localhost/api/v1/settings", { method: "PATCH", ifMatch, body }));

  it.each([
    ["sets the UPI ID", { upiVpa: "new@okaxis" }],
    ["clears the UPI ID", { upiVpa: "" }],
    ["changes the payee name", { upiPayeeName: "Someone Else" }],
  ])("asks for the Owner's password when a save %s", async (_label, change) => {
    const { db, state, updates } = branchDb();
    state.profile = { address: null, upiVpa: "forgegym@okaxis", upiPayeeName: "Forge Gym" };
    stepUpMock.mockRejectedValueOnce(new Error("step-up refused"));
    await expect(save(db, change)).rejects.toThrow("step-up refused");
    expect(updates).toEqual([]);

    await save(db, { ...change, currentPassword: "correct horse" });
    expect(stepUpMock).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ currentPassword: "correct horse" }),
      "branch.payment_payee",
    );
    expect(updates).toHaveLength(1);
  });

  it("does not ask for the password when the saved UPI details are sent back unchanged", async () => {
    const { db, state, updates } = branchDb();
    state.profile = { address: null, upiVpa: "forgegym@okaxis", upiPayeeName: null };
    await save(db, { address: "Pune", upiVpa: " forgegym@okaxis ", upiPayeeName: "" });
    expect(stepUpMock).not.toHaveBeenCalled();
    expect(updates).toHaveLength(1);
  });

  it("refuses a payee change that was not confirmed because the saved payee moved meanwhile", async () => {
    const { db, state, updates } = branchDb();
    state.profile = { address: null, upiVpa: "forgegym@okaxis", upiPayeeName: null };
    const transaction = db.transaction;
    db.transaction = async (fn) => {
      state.profile.upiVpa = "other@okaxis";
      return transaction(fn);
    };
    const error = (await save(db, { upiVpa: "forgegym@okaxis" }).then(
      () => null,
      (e: unknown) => e,
    )) as Problem;
    expect(error.status).toBe(403);
    expect(error.code).toBe("step-up-required");
    expect(updates).toEqual([]);
  });

  it("refuses a name another branch has, and allows a change of case in its own name", async () => {
    const { db, updates, otherBranches } = branchDb();
    otherBranches.push("Forge Downtown");
    const error = (await save(db, { name: "forge DOWNTOWN" }).then(
      () => null,
      (e: unknown) => e,
    )) as Problem;
    expect(error.status).toBe(409);
    expect(error.message).toBe("A branch with this name already exists.");
    expect(updates).toEqual([]);

    await save(db, { name: "FORGE Flagship" });
    expect(updates).toHaveLength(1);
    const check = db.one.mock.calls.filter(([sql]) => sql.includes("lower(name)=lower($1)")).at(-1);
    expect(check?.[1]).toEqual(["FORGE Flagship", "br_flagship"]);
  });

  it("GET /branches counts members and staff only when asked, and only for the desk", async () => {
    const { db } = branchDb();
    const list = route(adminRoutes, "GET", "/branches");
    const sqlFor = async (query: string, role: string) => {
      await list(ownerContext(db, `http://localhost/api/v1/branches${query}`, { role }));
      return String(db.rows.mock.calls.at(-1)?.[0]);
    };
    expect(await sqlFor("", "owner")).not.toContain("count(*)");
    expect(await sqlFor("?counts=true", "reception")).toContain('AS "activeMembers"');
    expect(await sqlFor("?counts=true", "trainer")).not.toContain("count(*)");
  });

  it("PATCH /settings saves the address and UPI payee, audits the changed fields, and GET /settings returns them", async () => {
    const { db, updates } = branchDb();
    const patch = route(adminRoutes, "PATCH", "/settings");
    const result = (await patch(
      ownerContext(db, "http://localhost/api/v1/settings", {
        method: "PATCH",
        ifMatch: '"2"',
        body: { address: "12 MG Road, Pune", upiVpa: "forgegym@okaxis", upiPayeeName: "Forge Gym", unknown: 1 },
      }),
    )) as { branch: Row };

    expect(updates).toHaveLength(1);
    expect(updates[0]?.slice(6)).toEqual(["12 MG Road, Pune", "forgegym@okaxis", "Forge Gym"]);
    expect(result.branch).toMatchObject({
      address: "12 MG Road, Pune",
      upiVpa: "forgegym@okaxis",
      upiPayeeName: "Forge Gym",
      version: 3,
    });
    expect(auditMock).toHaveBeenCalledWith(expect.anything(), "settings.updated", "branch", "br_flagship", {
      changedFields: ["address", "upiVpa", "upiPayeeName"],
    });
  });

  it("PATCH /settings rejects an invalid UPI ID before writing", async () => {
    const { db, updates } = branchDb();
    const patch = route(adminRoutes, "PATCH", "/settings");
    const error = (await patch(
      ownerContext(db, "http://localhost/api/v1/settings", {
        method: "PATCH",
        ifMatch: '"2"',
        body: { upiVpa: "not-a-upi-id" },
      }),
    ).catch((e: unknown) => e)) as Problem;
    expect(error.status).toBe(422);
    expect(error.code).toBe("validation-error");
    expect(error.message).toBe("Invalid UPI ID.");
    expect(updates).toEqual([]);
  });

  it("GET /branches gives every session the current branch's invoice profile", async () => {
    const { db, state } = branchDb();
    state.profile = { address: "Pune", upiVpa: "forgegym@okaxis", upiPayeeName: null };
    const list = route(adminRoutes, "GET", "/branches");
    const result = (await list(ownerContext(db, "http://localhost/api/v1/branches", { role: "reception" }))) as {
      items: Row[];
    };
    expect(result.items[0]).toMatchObject({ address: "Pune", upiVpa: "forgegym@okaxis", upiPayeeName: null });
    const sql = String(db.rows.mock.calls.at(-1)?.[0]);
    expect(sql).toContain("to_jsonb(b)->>'upi_vpa' AS \"upiVpa\"");
  });

  it("still saves the other settings, and explains itself, while the profile columns are missing", async () => {
    const { db, updates, schema } = branchDb();
    schema.applied = false;
    const patch = route(adminRoutes, "PATCH", "/settings");
    const send = (body: object, ifMatch: string) =>
      patch(ownerContext(db, "http://localhost/api/v1/settings", { method: "PATCH", ifMatch, body }));
    await expect(send({ upiVpa: "forgegym@okaxis" }, '"2"')).rejects.toThrow(
      "The invoice address and UPI ID need the latest database update first.",
    );
    expect(updates).toEqual([]);
    await send({ name: "Forge Central" }, '"2"');
    expect(updates[0]).toHaveLength(6);
    const update = db.rows.mock.calls.map(([sql]) => sql).find((sql) => sql.includes("UPDATE forge.branches"));
    expect(update).not.toContain("upi_vpa");
  });
});

describe("GET /invoices/{id} payment history and discount", () => {
  function invoiceDb(discount: Row | null) {
    const calls: Array<{ sql: string; values: unknown[] }> = [];
    const db = {
      one: vi.fn(async (sql: string, values: unknown[] = []) => {
        calls.push({ sql, values });
        if (sql.includes("membership_events")) return discount;
        if (sql.includes('i.void_reason AS "voidReason"'))
          return { id: "inv_1", number: "INV-2026-000001", version: 4, totalMinor: 120000, outstandingMinor: 20000 };
        return null;
      }),
      rows: vi.fn(async (sql: string, values: unknown[] = []) => {
        calls.push({ sql, values });
        if (sql.includes(`AS "paymentId"`))
          return [
            {
              paymentId: "pay_1",
              receivedAt: "2026-12-20T05:00:00.000Z",
              method: "upi_manual",
              externalReference: "UTR123",
              allocatedMinor: 100000,
            },
          ];
        if (sql.includes("FROM forge.invoice_lines")) return [{ id: "il_1", amountMinor: 120000 }];
        return [];
      }),
      transaction: async <T>(fn: () => Promise<T>) => fn(),
    };
    return { db, calls };
  }

  it("returns the payments applied to the invoice and the membership discount, branch-scoped", async () => {
    const { db, calls } = invoiceDb({ listPriceMinor: 150000, discountMinor: 30000, reason: "Corporate" });
    const get = route(billingRoutes, "GET", "/invoices/{id}");
    const result = (await get(
      ownerContext(db, "http://localhost/api/v1/invoices/inv_1", { role: "reception" }, { id: "inv_1" }),
    )) as Row;

    expect(result.discount).toEqual({ listPriceMinor: 150000, discountMinor: 30000, reason: "Corporate" });
    expect(result.payments).toEqual([
      {
        paymentId: "pay_1",
        receivedAt: "2026-12-20T05:00:00.000Z",
        method: "upi_manual",
        externalReference: "UTR123",
        allocatedMinor: 100000,
      },
    ]);
    const paymentsQuery = calls.find((c) => c.sql.includes(`AS "paymentId"`));
    const discountQuery = calls.find((c) => c.sql.includes("membership_events"));
    expect(paymentsQuery?.values).toEqual(["br_flagship", "inv_1"]);
    expect(discountQuery?.values).toEqual(["br_flagship", "inv_1"]);
    expect(paymentsQuery?.sql).toContain("branch_id=$1");
  });

  it("opens while Pay now's table is missing, and shows a waiting link once it exists", async () => {
    let applied = false;
    const { db } = invoiceDb(null);
    const invoice = db.one.getMockImplementation()!;
    db.one.mockImplementation(async (sql: string, values: unknown[] = []) => {
      if (sql.includes("to_regclass")) return { ready: applied };
      if (sql.includes("forge.payment_requests")) {
        if (!applied) throw new Error('relation "forge.payment_requests" does not exist');
        return { id: "opr_1", amountMinor: 20000, expiresAt: "2026-12-25T00:00:00Z" };
      }
      return invoice(sql, values);
    });
    const get = route(billingRoutes, "GET", "/invoices/{id}");
    const open = async () =>
      (await get(ownerContext(db, "http://localhost/api/v1/invoices/inv_1", {}, { id: "inv_1" }))) as Row;
    expect((await open()).onlinePayment).toBeNull();
    applied = true;
    expect((await open()).onlinePayment).toMatchObject({ id: "opr_1" });
  });

  it("returns discount null when the invoice has no discounted membership", async () => {
    const { db } = invoiceDb(null);
    const get = route(billingRoutes, "GET", "/invoices/{id}");
    const result = (await get(ownerContext(db, "http://localhost/api/v1/invoices/inv_1", {}, { id: "inv_1" }))) as Row;
    expect(result.discount).toBeNull();
  });
});
