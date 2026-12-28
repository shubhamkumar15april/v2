import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { auditMock } = vi.hoisted(() => ({ auditMock: vi.fn(async () => undefined) }));
vi.mock("@/server/services/audit", () => ({ audit: auditMock, auditMany: vi.fn() }));

import { makeContext, type Route } from "@/server/api/context";
import { routes } from "@/server/api/registry";
import { clearBurstThrottle } from "@/server/features/identity/credentials";

type Reply = (sql: string, values?: unknown[]) => unknown;

/** A database whose replies come from the test, recording every statement and the transaction it ran in. */
function fakeDb(one: Reply, rows: Reply = () => []) {
  const statements: { sql: string; values?: unknown[]; inTransaction: boolean }[] = [];
  let depth = 0;
  const record = (sql: string, values?: unknown[]) => statements.push({ sql, values, inTransaction: depth > 0 });
  return {
    statements,
    one: vi.fn(async (sql: string, values?: unknown[]) => {
      record(sql, values);
      return one(sql, values);
    }),
    rows: vi.fn(async (sql: string, values?: unknown[]) => {
      record(sql, values);
      return (rows(sql, values) as unknown[] | undefined) ?? [];
    }),
    transaction: vi.fn(async (run: () => Promise<unknown>) => {
      depth += 1;
      try {
        return await run();
      } finally {
        depth -= 1;
      }
    }),
  };
}

const branchRow = {
  id: "br_1",
  name: "Main",
  timeZone: "UTC",
  currency: "INR",
  defaultCountryCode: "+91",
  financialYearStartMonth: 4,
  isDefault: true,
  version: 1,
};

async function call(
  method: Route["method"],
  path: string,
  db: unknown,
  options: {
    role?: string;
    query?: string;
    params?: Record<string, string>;
    body?: unknown;
    ifMatch?: string;
    userId?: string;
  } = {},
) {
  const route = routes.find((r) => r.method === method && r.path === path);
  if (!route) throw new Error(`${method} ${path} is not registered`);
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.ifMatch) headers["if-match"] = options.ifMatch;
  const request = new NextRequest(`http://localhost/api/v1${path.replace(/[{}]/g, "")}${options.query ?? ""}`, {
    method,
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  const context = makeContext(request, db as never, options.params ?? {});
  context.session = {
    id: "s_1",
    userId: options.userId ?? "usr_owner",
    role: options.role ?? "owner",
    branchId: "br_1",
    branchName: "Main",
    mustChangePassword: false,
    memberId: null,
    trainerId: null,
  } as never;
  const result = await route.handler(context);
  return { result, context };
}

beforeEach(() => {
  // A fixed test value, not a real key.
  vi.stubEnv("FORGE_APP_SECRET", "q5h2k9cX1wQe7m0Yb3Zt8LrNfVu4jSaPdGo6iHlKyEw");
  auditMock.mockClear();
  clearBurstThrottle();
});

describe("API consolidation (docs/architecture/api-review.md)", () => {
  it.each([
    ["GET", "/preferences"],
    ["PUT", "/users/{id}/status"],
    ["POST", "/plans/{id}/archive"],
    ["GET", "/trainers/{id}/availability"],
    ["GET", "/classes/{id}/bookings"],
    ["GET", "/insights/attention-list"],
    // Removed on the owner's decision: no screen used them.
    ["GET", "/plans/{id}"],
    ["POST", "/invoices"],
    ["POST", "/payments/{id}/allocate"],
    ["POST", "/trainers/{id}/availability"],
    ["DELETE", "/trainers/{id}/availability/{availabilityId}"],
    ["POST", "/memberships/{id}/freezes/{freezeId}/cancel"],
    ["PATCH", "/announcements/{id}"],
    // Merged into the operation that already serves the same screen or record (second round).
    ["GET", "/setup/status"],
    ["GET", "/auth/mfa/status"],
    ["GET", "/members/{id}/suspensions"],
    ["GET", "/members/{id}/messaging-consent"],
    ["GET", "/members/{id}/consents"],
    ["POST", "/members/{id}/suspend"],
    ["POST", "/members/{id}/reactivate"],
    ["POST", "/members/{id}/trainer"],
    ["POST", "/leads/{id}/stage"],
    ["POST", "/classes/{id}/cancel"],
    ["POST", "/memberships/{id}/freeze"],
    ["POST", "/memberships/{id}/resume"],
    ["PUT", "/memberships/{id}/auto-renew"],
    ["POST", "/cash-desk/open"],
    ["POST", "/cash-desk/close"],
    ["GET", "/sales/catalog"],
    ["GET", "/occupancy"],
    ["PUT", "/preferences"],
    ["DELETE", "/me/preferences"],
    ["GET", "/integrations/reminders"],
    ["GET", "/integrations/payments/webhooks"],
    ["GET", "/portal/member"],
    ["GET", "/portal/trainer"],
  ])("no longer serves %s %s", (method, path) => {
    expect(routes.some((r) => r.method === method && r.path === path)).toBe(false);
  });

  it("keeps separate the operations that differ in ledger effect, audit meaning or caller", () => {
    for (const [method, path] of [
      ["POST", "/invoices/{id}/void"],
      ["POST", "/payments/{id}/refunds"],
      ["POST", "/memberships/{id}/cancel"],
      ["POST", "/bookings/{id}/cancel"],
      ["POST", "/webhooks/payments/{branchId}"],
    ])
      expect(
        routes.some((r) => r.method === method && r.path === path),
        `${method} ${path}`,
      ).toBe(true);
  });

  describe("PATCH /plans/{id} archives", () => {
    const plan = { id: "pln_1", name: "Gold", description: null, active: true, version: 2 };
    const db = () => fakeDb((sql) => (sql.includes("forge.plans") ? plan : undefined));

    it("with active:false, under If-Match, and audits it as an archive", async () => {
      const { result } = await call("PATCH", "/plans/{id}", db(), {
        params: { id: "pln_1" },
        body: { active: false },
        ifMatch: '"2"',
      });
      expect(result).toMatchObject({ id: "pln_1", name: "Gold", active: false, version: 3 });
      expect(auditMock.mock.calls.map((c) => (c as unknown[])[1])).toEqual(["plan.archived"]);
    });

    it("refuses a stale version and re-activation", async () => {
      await expect(
        call("PATCH", "/plans/{id}", db(), { params: { id: "pln_1" }, body: { active: false }, ifMatch: '"1"' }),
      ).rejects.toMatchObject({ status: 412 });
      await expect(
        call("PATCH", "/plans/{id}", db(), { params: { id: "pln_1" }, body: { active: true }, ifMatch: '"2"' }),
      ).rejects.toMatchObject({ status: 422, message: "active can only be set to false." });
      expect(auditMock).not.toHaveBeenCalled();
    });
  });

  describe("PATCH /users/{id} sets the status", () => {
    const user = { id: "usr_2", displayName: "Desk", role: "reception", status: "active", version: 4 };
    const db = (owners = 2) =>
      fakeDb(
        (sql) => {
          if (/count\(\*\)/i.test(sql)) return { count: owners, n: owners };
          return sql.includes("forge.users") ? user : undefined;
        },
        () => [],
      );

    it("disables with session revocation and its own audit action", async () => {
      const fake = db();
      const { result } = await call("PATCH", "/users/{id}", fake, {
        params: { id: "usr_2" },
        body: { status: "disabled" },
        ifMatch: '"4"',
      });
      expect(result).toMatchObject({ id: "usr_2", displayName: "Desk", status: "disabled", version: 5 });
      expect(fake.statements.some((s) => s.sql.includes("forge.sessions") && s.inTransaction)).toBe(true);
      expect(auditMock.mock.calls.map((c) => (c as unknown[])[1])).toEqual(["user.disabled"]);
      // PostgreSQL refuses the statement without the casts ("inconsistent types deduced for parameter $3").
      const update = fake.statements.find((s) => s.sql.includes("UPDATE forge.users SET display_name"));
      expect(update?.sql).not.toMatch(/\$[345](?!::text)/);
    });

    it("needs the current version", async () => {
      await expect(
        call("PATCH", "/users/{id}", db(), { params: { id: "usr_2" }, body: { status: "disabled" } }),
      ).rejects.toMatchObject({ status: 428 });
      await expect(
        call("PATCH", "/users/{id}", db(), { params: { id: "usr_2" }, body: { status: "gone" }, ifMatch: '"4"' }),
      ).rejects.toMatchObject({ status: 422 });
    });
  });
});

describe("PUT /inventory/{id}/sale-price", () => {
  it("needs the current version, so two people cannot overwrite each other's price", async () => {
    const item = { id: "item_1", name: "Water", salePriceMinor: 2000, version: 3 };
    const db = () => fakeDb((sql) => (sql.includes("forge.inventory_items") ? item : undefined));
    const send = (ifMatch?: string) =>
      call("PUT", "/inventory/{id}/sale-price", db(), {
        params: { id: "item_1" },
        body: { salePriceMinor: 2500 },
        ...(ifMatch ? { ifMatch } : {}),
      });
    await expect(send()).rejects.toMatchObject({ status: 428 });
    await expect(send('"2"')).rejects.toMatchObject({ status: 412 });
    const { context } = await send('"3"');
    expect(context.headers.get("etag")).toBe('"4"');
    expect(auditMock).toHaveBeenCalledOnce();
  });
});

describe("fields a role may not see (S-03, S-04)", () => {
  it("leaves branch member and staff counts out for trainers and members", async () => {
    for (const [role, visible] of [
      ["trainer", false],
      ["member", false],
      ["reception", true],
    ] as const) {
      const db = fakeDb(() => branchRow);
      await call("GET", "/branches", db, { role, query: "?counts=true" });
      const sql = db.statements.map((s) => s.sql).join("\n");
      expect(sql.includes("activeMembers"), role).toBe(visible);
      expect(sql.includes("staffCount"), role).toBe(visible);
    }
  });
});

describe("a member's price (S-03)", () => {
  it("is left out for trainers and kept for the desk", async () => {
    const db = () =>
      fakeDb(
        (sql) =>
          sql.includes("forge.branches")
            ? branchRow
            : { id: "mem_1", branchId: "br_1", status: "active", version: 1, count: 0, amount: 0 },
        (sql) => (sql.includes("forge.memberships") ? [{ id: "ms_1", planName: "Gold", priceMinor: 500000 }] : []),
      );
    const read = async (role: string) =>
      (await call("GET", "/members/{id}", db(), { role, params: { id: "mem_1" } })).result as {
        memberships: Record<string, unknown>[];
      };
    expect((await read("trainer")).memberships).toEqual([{ id: "ms_1", planName: "Gold" }]);
    expect((await read("reception")).memberships[0]).toMatchObject({ priceMinor: 500000 });
  });
});

describe("a member's phone, email and notes (S-13)", () => {
  const member = {
    id: "mem_1",
    branchId: "br_1",
    memberCode: "M-000001",
    firstName: "Ravi",
    lastName: "Kumar",
    phone: "+919812345678",
    email: "ravi@example.com",
    notes: "Pays late",
    duplicatePhoneReason: "Uses the phone of Sunita Kumar",
    status: "active",
    version: 1,
  };
  const db = () =>
    fakeDb((sql) => {
      if (sql.includes("forge.branches")) return branchRow;
      return sql.includes('AS "outstandingMinor"') ? { outstandingMinor: 0, unallocatedMinor: 0 } : member;
    });
  const hidden = { phone: null, email: null, notes: null, duplicatePhoneReason: null };
  const { phone, email, notes, duplicatePhoneReason } = member;
  const shown = { phone, email, notes, duplicatePhoneReason };

  it.each([
    ["owner", shown],
    ["manager", shown],
    ["reception", shown],
    ["trainer", hidden],
  ])("in the profile, for %s", async (role, expected) => {
    const params = { id: "mem_1" };
    const profile = await call("GET", "/members/{id}", db(), { role, params });
    expect(profile.result).toMatchObject({ firstName: "Ravi", ...expected });
  });

  it.each([
    ["owner", false],
    ["manager", false],
    ["reception", false],
    ["trainer", true],
  ])("in the list: the query hides the phone and searches name and code only, for %s", async (role, trainer) => {
    const list = fakeDb(() => branchRow);
    await call("GET", "/members", list, { role });
    const query = list.statements.find((s) => s.sql.includes("m.search_text"))!;
    expect(query.values?.[5]).toBe(trainer);
    expect(query.sql).toContain("CASE WHEN $6::bool THEN NULL ELSE m.phone END AS phone");
    expect(query.sql).toContain("NOT $6::bool OR (m.first_name||' '||m.last_name||' '||m.member_code) ILIKE $2");
  });
});

describe("one address per record: the merged writes", () => {
  const target = { params: { id: "x_1" } };

  it("a membership change names exactly one of freeze or autoRenew", async () => {
    for (const body of [{}, { freeze: null, autoRenew: true }])
      await expect(
        call(
          "PATCH",
          "/memberships/{id}",
          fakeDb(() => branchRow),
          { ...target, body },
        ),
      ).rejects.toMatchObject({ status: 422, message: "Send either freeze or autoRenew." });
  });

  it("moving a lead and cancelling a class now need the version the caller saw", async () => {
    const lead = {
      id: "x_1",
      stage: "new",
      version: 4,
      firstName: "A",
      lastName: "B",
      phone: "+919800000001",
      email: null,
    };
    const gymClass = { id: "x_1", status: "scheduled", version: 4, startsAt: new Date(), endsAt: new Date() };
    const db = fakeDb((sql) => {
      if (sql.includes("forge.branches")) return branchRow;
      return sql.includes("forge.leads") ? lead : gymClass;
    });
    for (const [path, body] of [
      ["/leads/{id}", { stage: "contacted" }],
      ["/classes/{id}", { status: "cancelled" }],
    ] as const) {
      await expect(call("PATCH", path, db, { ...target, body })).rejects.toMatchObject({ status: 428 });
      await expect(call("PATCH", path, db, { ...target, body, ifMatch: '"3"' })).rejects.toMatchObject({ status: 412 });
    }
    expect(auditMock).not.toHaveBeenCalled();
  });

  it("a class can only be set to cancelled", async () => {
    const db = fakeDb(() => ({ ...branchRow, id: "x_1", status: "scheduled", version: 4 }));
    await expect(
      call("PATCH", "/classes/{id}", db, { ...target, body: { status: "scheduled" }, ifMatch: '"4"' }),
    ).rejects.toMatchObject({ status: 422, message: "Invalid status." });
  });

  it("suspensions reach the desk but not trainers, and never-asked consent reads as opted out", async () => {
    const db = () =>
      fakeDb((sql) => {
        if (sql.includes("forge.branches")) return branchRow;
        if (sql.includes("messaging_consents")) return undefined;
        return {
          id: "mem_1",
          branchId: "br_1",
          firstName: "Ravi",
          version: 1,
          outstandingMinor: 0,
          unallocatedMinor: 0,
        };
      });
    const consent = {
      smsOptIn: false,
      whatsappOptIn: false,
      emailOptIn: false,
      updatedSource: "default_opt_out",
      updatedAt: null,
    };
    const params = { id: "mem_1" };
    const desk = await call("GET", "/members/{id}", db(), { role: "reception", params });
    expect(desk.result).toMatchObject({ suspensions: [], messagingConsent: consent });
    const coach = await call("GET", "/members/{id}", db(), { role: "trainer", params });
    expect(coach.result).toMatchObject({ suspensions: null, messagingConsent: consent });
  });
});

describe("limits on costly runs (S-07)", () => {
  it.each([
    ["GET", "/portal/member/export", "member"],
    ["POST", "/admin/reconciliation-incidents/run", "owner"],
    ["POST", "/renewals/auto-run", "manager"],
    ["POST", "/billing/overdue-reminders", "manager"],
    ["POST", "/integrations/biometrics/devices/sync", "manager"],
  ] as const)("refuses an eleventh %s %s in a minute", async (method, path, role) => {
    const db = fakeDb((sql) => {
      if (sql.includes("forge.auth_throttles")) return { attempts: 11 };
      return sql.includes("forge.branches") ? branchRow : undefined;
    });
    const body = path === "/billing/overdue-reminders" ? { body: { channel: "sms" } } : {};
    await expect(call(method, path, db, { role, ...body })).rejects.toMatchObject({
      status: 429,
      code: "rate-limit-exceeded",
    });
    expect(auditMock).not.toHaveBeenCalled();
  });

  it("records who ran a reconciliation, with its result, in one transaction (S-08)", async () => {
    const db = fakeDb((sql) => {
      if (sql.includes("forge.auth_throttles")) return { attempts: 1 };
      return sql.includes("reconcile_ledgers") ? { detectedCount: 3 } : undefined;
    });
    const { result } = await call("POST", "/admin/reconciliation-incidents/run", db);
    expect(result).toEqual({ detectedCount: 3 });
    expect(auditMock).toHaveBeenCalledWith(expect.anything(), "reconciliation.run", "branch", "br_1", {
      detectedCount: 3,
    });
    expect(db.statements.find((s) => s.sql.includes("reconcile_ledgers"))?.inTransaction).toBe(true);
  });
});

describe("messaging writes (S-05, S-06)", () => {
  const memberRow = { id: "mem_1", branchId: "br_1", status: "active", phone: "+919800000001", email: "m@example.com" };

  it("saves consent and its audit row together", async () => {
    const db = fakeDb((sql) => (sql.includes("forge.branches") ? branchRow : memberRow));
    auditMock.mockRejectedValueOnce(new Error("audit failed"));
    await expect(
      call("PUT", "/members/{id}/messaging-consent", db, { params: { id: "mem_1" }, body: { smsOptIn: true } }),
    ).rejects.toThrow("audit failed");
    expect(db.statements.find((s) => s.sql.includes("INSERT INTO forge.messaging_consents"))?.inTransaction).toBe(true);
  });

  it("claims due reminders so two runs cannot send the same one", async () => {
    const source = await import("node:fs").then((fs) =>
      fs.readFileSync(new URL("../../../src/server/features/integrations.ts", import.meta.url), "utf8"),
    );
    expect(source).toMatch(/FOR UPDATE SKIP LOCKED[\s\S]{0,200}next_attempt_at=now\(\) \+ interval '10 minutes'/);
  });
});
