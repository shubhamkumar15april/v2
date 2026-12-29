// Workflow gaps closed on 2026-12-24 (docs/audit/WORKFLOWS.md): class attendance (WF-35), delivery costs (WF-51) and
// moving a member to another branch (WF-15), against a fake database. .NET restates them on real PostgreSQL
// (DeskWorkflowTests, MemberTransferTests).
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/services/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/server/services/idempotency", () => ({
  idempotent: vi.fn(
    async (_c: unknown, _i: unknown, action: () => Promise<{ body: unknown }>) => (await action()).body,
  ),
}));
vi.mock("@/server/services/door-access", () => ({
  syncMemberDoorAccess: vi.fn(async () => undefined),
  removeDoorUsers: vi.fn(async () => undefined),
}));

import { makeContext, type Route } from "@/server/api/context";
import { Problem } from "@/server/domain/problem";
import { addDays, gymDay } from "@/server/domain/dates";
import { classRoutes } from "@/server/features/classes";
import { memberTransferRoutes } from "@/server/features/member-transfer";
import { operationRoutes } from "@/server/features/operations";
import { audit } from "@/server/services/audit";

type Answer = (sql: string, values: unknown[]) => unknown;

function fakeDb(answer: Answer) {
  const calls: { sql: string; values: unknown[] }[] = [];
  const ask = (sql: string, values: unknown[] = []) => {
    calls.push({ sql, values });
    return answer(sql, values);
  };
  const db = {
    one: async (sql: string, values?: unknown[]) => ask(sql, values) ?? null,
    rows: async (sql: string, values?: unknown[]) => {
      const result = ask(sql, values);
      return Array.isArray(result) ? result : [];
    },
    transaction: async <T>(run: () => Promise<T>) => run(),
  };
  return { db, wrote: (text: string) => calls.filter((c) => c.sql.includes(text)) };
}

async function send(routes: Route[], op: string, db: unknown, id: string, body: unknown) {
  const [method, path] = op.split(" ") as [string, string];
  const request = new NextRequest("http://localhost/api/v1/x", {
    method,
    headers: { "content-type": "application/json", "idempotency-key": "k1", "if-match": '"1"' },
    body: JSON.stringify(body),
  });
  const context = makeContext(request, db as never, { id });
  context.session = { id: "s", userId: "usr_1", role: "owner", branchId: "br_1" } as never;
  const route = routes.find((r) => r.method === method && r.path === path)!;
  try {
    return { body: (await route.handler(context)) as Record<string, unknown> };
  } catch (error) {
    if (!(error instanceof Problem)) throw error;
    return { problem: { code: error.code, message: error.message } };
  }
}

const branchRow = (id: string) => ({
  id,
  name: id === "br_1" ? "Main" : "North",
  timeZone: "UTC",
  currency: "INR",
  defaultCountryCode: "+91",
});
const today = gymDay("UTC");

beforeEach(() => vi.clearAllMocks());

describe("class attendance (WF-35)", () => {
  const mark = (startsAt: Date, found: number, status = "scheduled") => {
    const fake = fakeDb((sql) => {
      if (sql.includes("UPDATE forge.bookings")) return Array.from({ length: found }, (_, i) => ({ id: `b${i}` }));
      if (sql.includes("FROM forge.classes"))
        return { id: "cls_1", name: "Spin", startsAt, endsAt: startsAt, status, version: 1, capacity: 5 };
      return undefined;
    });
    const attendance = [
      { bookingId: "b0", status: "attended" },
      { bookingId: "b1", status: "no_show" },
    ];
    return send(classRoutes, "PATCH /classes/{id}", fake.db, "cls_1", { attendance }).then((r) => ({ ...r, ...fake }));
  };

  it("marks a class that has started and says who came in the audit log", async () => {
    const { body } = await mark(new Date(Date.now() - 60_000), 2);
    expect(body).toMatchObject({ id: "cls_1", version: 1 });
    expect(audit).toHaveBeenCalledWith(expect.anything(), "class.attendance_marked", "class", "cls_1", {
      attended: 1,
      noShow: 1,
      cleared: 0,
    });
  });

  it("refuses an upcoming or cancelled class, and a booking of another class", async () => {
    expect((await mark(new Date(Date.now() + 60_000), 2)).problem?.message).toBe(
      "Attendance can be marked once the class has started.",
    );
    expect((await mark(new Date(0), 2, "cancelled")).problem?.message).toBe("Class is cancelled.");
    expect((await mark(new Date(0), 1)).problem?.message).toBe("Booking not found.");
  });
});

describe("delivery cost (WF-51)", () => {
  const move = async (body: unknown) => {
    const fake = fakeDb((sql) => {
      if (sql.includes("FROM forge.branches")) return branchRow("br_1");
      if (sql.includes("FROM forge.inventory_items")) return { id: "itm_1", reorder_threshold: 2, supplier: "Acme" };
      if (sql.includes("sum(delta)")) return [{ item_id: "itm_1", qty: "3" }];
      return undefined;
    });
    return { ...(await send(operationRoutes, "POST /inventory/{id}/movements", fake.db, "itm_1", body)), ...fake };
  };

  it("records the expense with the movement, only when there is a cost", async () => {
    const paid = await move({ delta: 10, reason: "received", cost: { amountMinor: 50000 } });
    expect(paid.body).toMatchObject({ onHand: 13, expenseId: expect.stringMatching(/^exp_/) });
    const [expense] = paid.wrote("expenses");
    expect(expense!.values).toEqual(expect.arrayContaining(["Stock purchase", 50000, "Acme", today]));
    const free = await move({ delta: 10, reason: "received" });
    expect(free.body).toMatchObject({ expenseId: null });
    expect(free.wrote("expenses")).toHaveLength(0);
  });

  it("refuses a cost on stock going out", async () => {
    const out = await move({ delta: -1, reason: "issued", cost: { amountMinor: 1 } });
    expect(out.problem?.message).toBe("Only stock coming in can have a cost.");
  });
});

describe("moving a member to another branch (WF-15)", () => {
  type Situation = {
    live?: Record<string, unknown>[];
    open?: Record<string, unknown>;
    suspended?: boolean;
    closed?: boolean;
    returning?: boolean;
    login?: boolean;
    status?: string;
  };
  const plan = (over: Record<string, unknown> = {}) => ({
    id: "ms_1",
    start_date: addDays(today, -5),
    end_date: addDays(today, 20),
    cancel_effective_date: null,
    plan_name: "Monthly",
    target_version_id: "pv_north",
    frozen: false,
    ...over,
  });

  async function move(s: Situation = {}, branchId = "br_2") {
    const fake = fakeDb((sql, values) => {
      if (sql.includes(`AS "closedAt"`)) return { closedAt: s.closed ? "2026-12-01" : null };
      if (sql.includes("FROM forge.branches")) return branchRow(String(values[0]));
      if (sql.includes("AS erasure")) return { due: 0, credit: 0, erasure: false, ...s.open };
      if (sql.includes("forge.member_suspensions")) return s.suspended ? { id: "sus_1" } : null;
      if (sql.includes("target_version_id")) return s.live ?? [plan()];
      if (sql.includes("SET status='active',email"))
        return s.returning ? { id: "mem_before", memberCode: "M-000001" } : null;
      if (sql.includes("member_sequences")) return { last_number: 42 };
      if (sql.includes("UPDATE forge.users")) return s.login ? { id: "usr_member" } : null;
      if (sql.includes("FROM forge.members m WHERE m.id"))
        return {
          id: "mem_1",
          firstName: "Meera",
          lastName: "Rao",
          phone: "+919812345678",
          email: "meera@example.com",
          notes: null,
          status: s.status ?? "active",
          allowDuplicatePhone: false,
          duplicatePhoneReason: null,
        };
      return undefined;
    });
    const body = { branchId, reason: "Moved house" };
    return { ...(await send(memberTransferRoutes, "POST /members/{id}/transfer", fake.db, "mem_1", body)), ...fake };
  }

  it("is for Owners only", () => {
    expect(memberTransferRoutes[0]!.access).toEqual(["owner"]);
  });

  it("creates the member there with the days left at no charge, and raises no invoice", async () => {
    const moved = await move({ login: true });
    expect(moved.body).toMatchObject({
      previousMemberId: "mem_1",
      memberCode: "M-000042",
      branchName: "North",
      memberships: [{ startDate: today, endDate: addDays(today, 20), status: "active" }],
    });
    const added = moved.wrote("INSERT").find((c) => c.sql.includes("memberships"));
    expect(added!.values).toEqual(expect.arrayContaining(["br_2", "pv_north", 0]));
    expect(moved.wrote("INSERT").some((c) => c.sql.includes("invoices"))).toBe(false);
    expect(moved.wrote("forge.cancel_membership")[0]!.values).toEqual(["br_1", "ms_1", today, "usr_1"]);
    expect(moved.wrote("SET status='inactive'")[0]!.values).toEqual(["mem_1"]);
    expect(moved.wrote("UPDATE forge.sessions")[0]!.values).toEqual(["usr_member", "branch_changed"]);
  });

  it("keeps the dates of an upcoming plan and a cancellation already planned", async () => {
    const moved = await move({
      live: [plan({ start_date: addDays(today, 3), cancel_effective_date: addDays(today, 9) })],
    });
    expect(moved.body).toMatchObject({ memberships: [{ startDate: addDays(today, 3), status: "scheduled" }] });
    expect(moved.wrote("INSERT").find((c) => c.sql.includes("memberships"))!.values).toContain(addDays(today, 9));
  });

  it("gives someone who comes back their old record", async () => {
    const moved = await move({ returning: true });
    expect(moved.body).toMatchObject({ memberId: "mem_before", memberCode: "M-000001" });
    expect(moved.wrote("member_sequences")).toHaveLength(0);
  });

  it.each<[string, Situation]>([
    ["Settle the member's unpaid invoices before moving them.", { open: { due: 100 } }],
    ["Use or refund the member's unallocated credit before moving them.", { open: { credit: 100 } }],
    ["Decide the member's deletion request before moving them.", { open: { erasure: true } }],
    ["Lift the member's suspension before moving them.", { suspended: true }],
    ["End or call off the member's freeze before moving them.", { live: [plan({ frozen: true })] }],
    ['North has no active plan named "Monthly". Add it there first.', { live: [plan({ target_version_id: null })] }],
    ["This member has left the gym. Bring them back before moving them.", { status: "inactive" }],
    ["North is closed and takes no new members.", { closed: true }],
  ])("refuses: %s", async (message, situation) => {
    const refused = await move(situation);
    expect(refused.problem).toEqual({ code: situation.closed ? "branch-closed" : "transfer-not-allowed", message });
    expect(refused.wrote("INSERT")).toHaveLength(0);
    expect(refused.wrote("forge.cancel_membership")).toHaveLength(0);
  });

  it("refuses the branch the member is already in", async () => {
    expect((await move({}, "br_1")).problem?.message).toBe("Choose a different branch.");
  });
});
