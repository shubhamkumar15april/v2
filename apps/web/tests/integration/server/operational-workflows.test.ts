// Round 8 workflows (docs/audit/WORKFLOWS.md): check-out, suspension, complaints, cash desk, product sale,
// discounts, plan change, overdue reminders and inactive members, against a fake database.
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/services/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/server/features/identity/credentials", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/features/identity/credentials")>()),
  throttle: vi.fn(async () => 1),
}));
vi.mock("@/server/services/idempotency", () => ({
  idempotent: vi.fn(async (_context: unknown, _input: unknown, action: () => Promise<{ body: unknown }>) => {
    const result = await action();
    return result.body;
  }),
}));
vi.mock("@/server/services/branches", () => ({
  branch: vi.fn(async () => ({
    id: "br_flagship",
    name: "Forge Flagship",
    timeZone: "UTC",
    currency: "INR",
    financialYearStartMonth: 4,
  })),
  branchProjection: "b.id,b.name",
  defaultPolicies: {},
}));
// A plain stub: importOriginal would load members.ts -> biometrics -> memberships before this mock exists.
vi.mock("@/server/services/member-records", () => ({
  member: vi.fn(async (_context: unknown, memberId: string) => ({ id: memberId, status: "active", memberCode: "M1" })),
  memberAccess: vi.fn(async () => "active"),
}));
vi.mock("@/server/features/members", () => ({
  assignTrainer: vi.fn(async () => undefined),
  createMemberRecord: vi.fn(async () => ({ id: "mem_new", status: "active", memberCode: "M2" })),
  memberRoutes: [],
}));
vi.mock("@/server/services/door-access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/services/door-access")>()),
  syncMemberDoorAccess: vi.fn(async () => undefined),
}));

import { makeContext, type Route } from "@/server/api/context";
import { Problem } from "@/server/domain/problem";
import { backOfficeRoutes } from "@/server/features/backoffice";
import { classRoutes } from "@/server/features/classes";
import { complaintRoutes } from "@/server/features/complaints";
import { frontDeskRoutes } from "@/server/features/frontdesk";
import { membershipRoutes } from "@/server/features/memberships";
import { renewalRoutes } from "@/server/features/renewals";

type Call = { sql: string; values: unknown[] };

function fakeDb(answer: (sql: string, values: unknown[]) => unknown) {
  const calls: Call[] = [];
  const record = (sql: string, values: unknown[] = []) => {
    calls.push({ sql, values });
    return answer(sql, values);
  };
  const db = {
    one: vi.fn(async (sql: string, values?: unknown[]) => record(sql, values)),
    rows: vi.fn(async (sql: string, values?: unknown[]) => {
      const result = record(sql, values);
      return Array.isArray(result) ? result : [];
    }),
    transaction: async <T>(fn: () => Promise<T>) => fn(),
  };
  return { db, calls };
}

async function call(
  routes: Route[],
  method: string,
  path: string,
  db: unknown,
  { params = {}, body = {}, headers = {}, role = "owner", query = "" } = {} as {
    params?: Record<string, string>;
    body?: unknown;
    headers?: Record<string, string>;
    role?: string;
    query?: string;
  },
) {
  const request = new NextRequest(`http://localhost/api/v1/x${query}`, {
    method,
    headers: { "content-type": "application/json", "idempotency-key": "k1", ...headers },
    body: method === "GET" ? undefined : JSON.stringify(body),
  });
  const context = makeContext(request, db as never, params);
  context.session = { id: "sess_1", userId: "usr_1", role, branchId: "br_flagship" } as never;
  const route = routes.find((r) => r.method === method && r.path === path);
  if (!route) throw new Error(`No route ${method} ${path}`);
  try {
    return { result: (await route.handler(context)) as Record<string, unknown> };
  } catch (error) {
    if (!(error instanceof Problem)) throw error;
    return { error };
  }
}

describe("check-out (WF-26)", () => {
  const attendance = (checkedOut: boolean) => (sql: string) => {
    if (sql.includes("to_regclass(")) return { ready: true };
    if (sql.includes("FROM forge.attendance WHERE id=$1"))
      return { id: "att_1", member_id: "mem_1", checked_in_at: new Date(Date.now() - 3_600_000) };
    if (sql.includes("INSERT INTO forge.attendance_checkouts"))
      return checkedOut ? [] : [{ checked_out_at: new Date() }];
    return undefined;
  };

  it("records the check-out once", async () => {
    const { db, calls } = fakeDb(attendance(false));
    const { result } = await call(frontDeskRoutes, "POST", "/check-ins/{id}/check-out", db, {
      params: { id: "att_1" },
    });
    expect(result?.attendanceId).toBe("att_1");
    expect(calls.some((c) => c.sql.includes("ON CONFLICT (attendance_id) DO NOTHING"))).toBe(true);
    // forge_runtime may not UPDATE attendance, so a row lock would be refused with "permission denied".
    expect(calls.some((c) => c.sql.includes("FOR UPDATE"))).toBe(false);
  });

  it("refuses a second check-out", async () => {
    const { db } = fakeDb(attendance(true));
    const { error } = await call(frontDeskRoutes, "POST", "/check-ins/{id}/check-out", db, { params: { id: "att_1" } });
    expect(error?.status).toBe(409);
    expect(error?.code).toBe("already-checked-out");
  });
});

describe("suspension (WF-13/14)", () => {
  const suspended = (sql: string) =>
    sql.includes("FROM forge.member_suspensions")
      ? { id: "msp_1", reason: "Unpaid", suspendedAt: new Date(), suspended: true }
      : undefined;

  it("refuses to suspend twice", async () => {
    const { db } = fakeDb(suspended);
    const { error } = await call(frontDeskRoutes, "PUT", "/members/{id}/suspension", db, {
      params: { id: "mem_1" },
      body: { suspended: true, reason: "Unpaid" },
    });
    expect(error?.code).toBe("already-suspended");
  });

  it("blocks desk check-in of a suspended member before anything is written", async () => {
    const { db, calls } = fakeDb(suspended);
    const { error } = await call(classRoutes, "POST", "/check-ins", db, { body: { memberId: "mem_1" } });
    expect(error?.status).toBe(403);
    expect(error?.code).toBe("member-suspended");
    expect(calls.some((c) => c.sql.includes("INSERT INTO forge.attendance"))).toBe(false);
  });

  it("blocks class booking of a suspended member", async () => {
    const { db } = fakeDb(suspended);
    const { error } = await call(classRoutes, "POST", "/bookings", db, {
      body: { memberId: "mem_1", classId: "cls_1" },
    });
    expect(error?.code).toBe("member-suspended");
  });

  it("reactivation needs an open suspension", async () => {
    const { db } = fakeDb(() => undefined);
    const { error } = await call(frontDeskRoutes, "PUT", "/members/{id}/suspension", db, {
      params: { id: "mem_1" },
      body: { suspended: false },
    });
    expect(error?.code).toBe("not-suspended");
  });

  it("refuses a request that does not say which way to switch", async () => {
    for (const suspended of [undefined, null, "true", 1]) {
      const { db, calls } = fakeDb(() => undefined);
      const { error } = await call(frontDeskRoutes, "PUT", "/members/{id}/suspension", db, {
        params: { id: "mem_1" },
        body: { suspended, reason: "x" },
      });
      expect(error?.status).toBe(422);
      expect(error?.message).toBe("suspended must be true or false.");
      expect(calls.some((c) => /^(INSERT|UPDATE)/.test(c.sql.trim()))).toBe(false);
    }
  });
});

describe("complaints (WF-48)", () => {
  const complaint = (status: string) => (sql: string) =>
    sql.includes("FROM forge.complaints WHERE id=$1 AND branch_id=$2 FOR UPDATE")
      ? {
          id: "cmp_1",
          status,
          priority: "normal",
          assignee_user_id: null,
          resolution: null,
          resolved_at: null,
          version: 3,
        }
      : sql.includes("FROM forge.complaints c")
        ? { id: "cmp_1", version: 4 }
        : undefined;
  const patch = (status: string, body: object, role = "owner") =>
    call(complaintRoutes, "PATCH", "/complaints/{id}", fakeDb(complaint(status)).db, {
      params: { id: "cmp_1" },
      body,
      role,
      headers: { "if-match": '"3"' },
    });

  it("only management closes a complaint", async () => {
    const { error } = await patch("resolved", { status: "closed", resolution: "Fixed" }, "reception");
    expect(error?.status).toBe(403);
  });

  it("requires a resolution to resolve", async () => {
    const { error } = await patch("in_progress", { status: "resolved" });
    expect(error?.message).toBe("resolution is required to resolve or close a complaint.");
  });

  it("never reopens a closed complaint", async () => {
    const { error } = await patch("closed", { status: "in_progress" });
    expect(error?.status).toBe(409);
  });

  it("checks the version", async () => {
    const { error } = await call(complaintRoutes, "PATCH", "/complaints/{id}", fakeDb(complaint("open")).db, {
      params: { id: "cmp_1" },
      body: { status: "in_progress" },
      headers: { "if-match": '"2"' },
    });
    expect(error?.status).toBe(412);
  });
});

describe("cash desk (WF-57/58)", () => {
  const open = (sql: string) => {
    if (sql.includes("status='open' FOR UPDATE"))
      return {
        id: "csh_1",
        status: "open",
        currency: "INR",
        opening_float_minor: "50000",
        opened_by: "usr_1",
        opened_at: new Date(Date.now() - 3_600_000),
      };
    if (sql.includes("AS cash_in")) return { cash_in: "120000", cash_out: "20000" };
    if (sql.includes("SELECT * FROM forge.cash_sessions WHERE id=$1"))
      return {
        id: "csh_1",
        status: "closed",
        currency: "INR",
        opening_float_minor: "50000",
        opened_by: "usr_1",
        opened_at: new Date(),
        cash_in_minor: "120000",
        cash_out_minor: "20000",
        expected_minor: "150000",
        counted_minor: "150000",
        variance_minor: "0",
        close_note: null,
        closed_by: "usr_1",
        closed_at: new Date(),
      };
    return undefined;
  };

  it("expects float + cash in - cash refunds and records the variance", async () => {
    const { db, calls } = fakeDb(open);
    const { result } = await call(backOfficeRoutes, "PUT", "/cash-desk", db, {
      body: { status: "closed", countedMinor: 150000 },
    });
    const update = calls.find((c) => c.sql.includes("UPDATE forge.cash_sessions"));
    expect(update?.values.slice(1, 6)).toEqual([120000, 20000, 150000, 150000, 0]);
    expect(result?.varianceMinor).toBe(0);
  });

  it("needs a note when the count is off", async () => {
    const { db } = fakeDb(open);
    const { error } = await call(backOfficeRoutes, "PUT", "/cash-desk", db, {
      body: { status: "closed", countedMinor: 149000 },
    });
    expect(error?.message).toBe("note is required when the counted cash differs from the expected cash.");
  });

  it("opens only once", async () => {
    const { db } = fakeDb((sql) => (sql.includes("status='open' FOR UPDATE") ? { "?column?": 1 } : undefined));
    const { error } = await call(backOfficeRoutes, "PUT", "/cash-desk", db, {
      body: { status: "open", openingFloatMinor: 0 },
    });
    expect(error?.code).toBe("cash-session-open");
  });

  it("refuses an unknown status", async () => {
    const { db } = fakeDb(() => undefined);
    const { error } = await call(backOfficeRoutes, "PUT", "/cash-desk", db, { body: { openingFloatMinor: 0 } });
    expect(error?.message).toBe("Invalid status.");
  });
});

describe("staff shifts (WF-43)", () => {
  const remove = (endsAt: Date, deleted: unknown[]) => {
    const { db, calls } = fakeDb((sql) =>
      sql.includes("SELECT id,user_id,ends_at FROM forge.staff_shifts")
        ? { id: "shf_1", user_id: "usr_2", ends_at: endsAt }
        : sql.startsWith("DELETE FROM forge.staff_shifts")
          ? deleted
          : undefined,
    );
    return { calls, outcome: call(backOfficeRoutes, "DELETE", "/shifts/{id}", db, { params: { id: "shf_1" } }) };
  };
  const later = () => new Date(Date.now() + 3_600_000);

  it("deletes an upcoming shift without a row lock", async () => {
    const { calls, outcome } = remove(later(), [{ id: "shf_1" }]);
    expect((await outcome).error).toBeUndefined();
    // forge_runtime may not UPDATE staff_shifts, so a row lock would be refused with "permission denied".
    expect(calls.some((c) => c.sql.includes("FOR UPDATE"))).toBe(false);
  });

  it("answers 404 when another request deleted it first", async () => {
    expect((await remove(later(), []).outcome).error?.status).toBe(404);
  });

  it("keeps a shift that has ended", async () => {
    expect((await remove(new Date(Date.now() - 1000), []).outcome).error?.status).toBe(409);
  });
});

describe("product sale (WF-50)", () => {
  const stock = (onHand: string) => (sql: string) => {
    if (sql.includes("FROM forge.inventory_items"))
      return [{ id: "itm_1", name: "Whey", sale_price_minor: "2500", currency: "INR" }];
    if (sql.includes("FROM forge.inventory_movements")) return [{ item_id: "itm_1", qty: onHand }];
    if (sql.includes("invoice_sequences")) return { last_number: 7 };
    return undefined;
  };

  it("refuses to sell more than is in stock", async () => {
    const { db, calls } = fakeDb(stock("1"));
    const { error } = await call(backOfficeRoutes, "POST", "/sales", db, {
      body: { memberId: "mem_1", lines: [{ itemId: "itm_1", quantity: 2 }] },
    });
    expect(error?.code).toBe("negative-stock");
    expect(calls.some((c) => c.sql.includes("INSERT INTO forge.invoices"))).toBe(false);
  });

  it("invoices at the sale price and moves stock out in one go", async () => {
    const { db, calls } = fakeDb(stock("5"));
    const { result } = await call(backOfficeRoutes, "POST", "/sales", db, {
      body: {
        memberId: "mem_1",
        lines: [
          { itemId: "itm_1", quantity: 1 },
          { itemId: "itm_1", quantity: 1 },
        ],
      },
    });
    expect((result?.invoice as { totalMinor: number }).totalMinor).toBe(5000);
    const movement = calls.find((c) => c.sql.startsWith("INSERT") && c.sql.includes("inventory_movements"));
    expect(movement?.values).toContain(-2);
    expect(movement?.values).toContain("sale");
  });
});

describe("discounts (WF-22) and plan change (WF-11/12)", () => {
  const plan = (sql: string) =>
    sql.includes("FROM forge.plan_versions v JOIN forge.plans p")
      ? {
          id: "pv_1",
          version_no: 1,
          duration_days: 30,
          price_minor: "100000",
          currency: "INR",
          plan_name: "Monthly",
          active: true,
        }
      : sql.includes("invoice_sequences")
        ? { last_number: 1 }
        : undefined;
  const enroll = async (body: object, role = "owner") => {
    const fake = fakeDb(plan);
    const outcome = await call(membershipRoutes, "POST", "/enrollments", fake.db, {
      body: { memberId: "mem_1", planVersionId: "pv_1", startDate: "2026-12-21", ...body },
      role,
    });
    return { ...outcome, calls: fake.calls };
  };

  it("charges the discounted price and records why", async () => {
    const { result, calls } = await enroll({ discountMinor: 10000, discountReason: "Corporate" });
    expect((result?.invoice as { totalMinor: number }).totalMinor).toBe(90000);
    const membership = calls.find((c) => c.sql.includes("INSERT INTO forge.memberships"));
    expect(membership?.values).toContain(90000);
    const event = calls.find((c) => c.sql.includes("append_membership_event"));
    expect(JSON.parse(event?.values[5] as string)).toEqual({
      listPriceMinor: 100000,
      discountMinor: 10000,
      discountReason: "Corporate",
    });
  });

  it("leaves discounts to management", async () => {
    const { error } = await enroll({ discountMinor: 10000, discountReason: "Friend" }, "reception");
    expect(error?.status).toBe(403);
  });

  it("caps a discount at the plan price", async () => {
    const { error } = await enroll({ discountMinor: 100001, discountReason: "Too much" });
    expect(error?.message).toBe("discountMinor cannot exceed the plan price.");
  });

  it("refuses a plan change to the same plan version", async () => {
    const { db } = fakeDb((sql) =>
      sql.includes("FROM forge.memberships WHERE id=$1")
        ? {
            id: "ms_1",
            member_id: "mem_1",
            plan_version_id: "pv_1",
            start_date: "2026-12-01",
            end_date: "2026-12-30",
            status: "active",
            cancel_effective_date: null,
          }
        : undefined,
    );
    const { error } = await call(membershipRoutes, "POST", "/memberships/{id}/change-plan", db, {
      params: { id: "ms_1" },
      body: { planVersionId: "pv_1" },
    });
    expect(error?.message).toBe("Choose a different plan version.");
  });
});

describe("overdue reminders (WF-19) and inactive members (WF-47)", () => {
  it("queues one reminder per invoice, channel and day for opted-in members only", async () => {
    const { db, calls } = fakeDb((sql) =>
      sql.includes("INSERT INTO forge.reminder_jobs") ? [{ id: "rem_1" }] : undefined,
    );
    const { result } = await call(renewalRoutes, "POST", "/billing/overdue-reminders", db, {
      body: { channel: "sms" },
    });
    expect(result?.queued).toBe(1);
    const insert = calls.find((c) => c.sql.includes("INSERT INTO forge.reminder_jobs"))!;
    expect(insert.sql).toContain("mc.sms_opt_in");
    expect(insert.sql).toContain("'invoice-overdue:'||i.id||':'||$3::text||':'||$2::text");
  });

  it("validates the channel", async () => {
    const { db } = fakeDb(() => undefined);
    const { error } = await call(renewalRoutes, "POST", "/billing/overdue-reminders", db, { body: { channel: "fax" } });
    expect(error?.status).toBe(422);
  });

  it("validates the inactivity window", async () => {
    const { db } = fakeDb(() => undefined);
    const { error } = await call(renewalRoutes, "GET", "/members/inactive", db, { query: "?days=0" });
    expect(error?.message).toBe("days must be a whole number between 1 and 365.");
  });
});
