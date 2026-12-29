// Complaints, shifts, the cash desk, sale prices, suspensions and automatic renewal arrive with
// 20261221000300_operational_workflows.sql. The live database does not have that update yet, so these features say so
// instead of failing, and everything around them (member pages, check-in, booking, stock) keeps working. Delete this file, and server/api/pending-update.ts, once the live database is past it.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/platform/supabase-auth", () => import("./support/fake-auth"));

import type { Client } from "./support/client";
import { useAuthDatabase } from "./support/fake-auth";
import { fakeFetch } from "./support/fake-outside";
import { setUpGym } from "./support/gym";
import { createTestDatabase, hasTestServer, type TestDatabase } from "./support/test-database";

const checkOut = "Check-out needs the latest database update first.";
const complaints = "Complaints need the latest database update first.";
const shifts = "Shifts need the latest database update first.";
const cashDesk = "The cash desk needs the latest database update first.";
const suspending = "Suspending a member needs the latest database update first.";
const renewing = "Automatic renewal needs the latest database update first.";
const selling = "Selling products needs the latest database update first.";

describe.skipIf(!hasTestServer())("a database without the operational workflows", { timeout: 60_000 }, () => {
  let database: TestDatabase;
  let owner: Client;
  let memberId: string;
  const logged: string[] = [];

  beforeAll(async () => {
    vi.stubEnv("FORGE_ROW_SECURITY", "off"); // needs the newest update
    vi.stubEnv("FORGE_APP_SECRET", randomBytes(32).toString("base64url"));
    vi.stubGlobal("fetch", fakeFetch);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation((line: string) => void logged.push(String(line)));
    database = await createTestDatabase({ upTo: "20261209000400_m5_providers_integrations.sql" });
    useAuthDatabase(database);
    owner = (await setUpGym(database, `Test-${randomBytes(12).toString("base64url")}`)).owner;
  }, 60_000);

  afterAll(async () => {
    await database?.drop();
  });

  async function expectRefusal(detail: string, method: string, path: string, body?: unknown, version?: number) {
    const answer = await owner.send(method, path, body, version ? { "if-match": `"${version}"` } : {});
    expect({ path, status: answer.status, detail: answer.body?.detail }).toEqual({ path, status: 409, detail });
    expect(answer.body.type).toMatch(/\/conflict$/);
  }

  it("still enrolls a member, opens the member, checks them in, books a class and freezes the membership", async () => {
    const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    await owner.ok("POST", "/plans", {
      name: "Monthly",
      description: "One month",
      durationDays: 30,
      priceMinor: 200_000,
      currency: "INR",
      freezeAllowed: true,
      maxFreezeDays: 10,
      effectiveFrom: null,
    });
    const plan = (await owner.ok("GET", "/plans")).items[0];
    const member = await owner.ok("POST", "/members", {
      firstName: "Meera",
      lastName: "Test",
      phone: "9812345678",
      email: "meera@example.test",
      notes: null,
      legacyReference: null,
    });
    memberId = member.id;
    const { membership } = await owner.ok("POST", "/enrollments", {
      memberId,
      member: null,
      planVersionId: plan.versions[0].id,
      startDate: day(0),
      trainerId: null,
    });
    expect((await owner.ok("GET", `/members/${memberId}`)).suspensions).toEqual([]);
    const visit = await owner.ok("POST", "/check-ins", { memberId, source: "desk" });
    await expectRefusal(checkOut, "POST", `/check-ins/${visit.id}/check-out`);
    const lesson = await owner.ok("POST", "/classes", {
      name: "Yoga",
      trainerId: null,
      startsAt: new Date(Date.now() + 5 * 3_600_000).toISOString(),
      endsAt: new Date(Date.now() + 6 * 3_600_000).toISOString(),
      capacity: 5,
    });
    await owner.ok("POST", "/bookings", { classId: lesson.id, memberId });
    const frozen = await owner.ok("PATCH", `/memberships/${membership.id}`, {
      freeze: { startDate: day(2), plannedResumeDate: day(4), reason: "Travel" },
    });
    expect(frozen.autoRenew).toBe(false);
    await expectRefusal(renewing, "PATCH", `/memberships/${membership.id}`, { autoRenew: true });
    await expectRefusal(renewing, "POST", "/renewals/auto-run");
    await expectRefusal(suspending, "PUT", `/members/${memberId}/suspension`, { suspended: true, reason: "Unpaid" });
  });

  it("names the missing update on every complaint operation, and logs which table is missing", async () => {
    await expectRefusal(complaints, "GET", "/complaints");
    await expectRefusal(complaints, "POST", "/complaints", {
      category: "facility",
      subject: "Fan",
      details: "The fan is loud.",
    });
    await expectRefusal(complaints, "PATCH", "/complaints/cmp_1", { status: "resolved" }, 1);
    expect(logged.some((line) => line.includes('"missing":"forge.complaints"'))).toBe(true);
  });

  it("names it on every shift operation", async () => {
    const user = (await owner.ok("GET", "/session")).user;
    const at = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
    await expectRefusal(shifts, "GET", "/shifts");
    await expectRefusal(shifts, "POST", "/shifts", { userId: user.id, startsAt: at(1), endsAt: at(5) });
    await expectRefusal(shifts, "DELETE", "/shifts/shf_1");
  });

  it("names it at the cash desk", async () => {
    await expectRefusal(cashDesk, "GET", "/cash-desk");
    await expectRefusal(cashDesk, "PUT", "/cash-desk", { status: "open", openingFloatMinor: 0 });
    await expectRefusal(cashDesk, "PUT", "/cash-desk", { status: "closed", countedMinor: 0 });
  });

  it("opens Inventory and takes stock in, with no sale price, and refuses to set one", async () => {
    await owner.ok("POST", "/inventory", {
      name: "Shaker",
      category: "Retail",
      unit: "pcs",
      reorderThreshold: 2,
      supplier: "",
      unitCostMinor: 1_000,
    });
    const item = (await owner.ok("GET", "/inventory")).items[0];
    expect(item).toMatchObject({ name: "Shaker", unitCostMinor: 1_000, salePriceMinor: null, onHand: 0 });
    await owner.ok("POST", `/inventory/${item.id}/movements`, { delta: 5, reason: "received", note: null });
    const stocked = (await owner.ok("GET", "/inventory")).items[0];
    expect(stocked.onHand).toBe(5);
    await expectRefusal(selling, "PUT", `/inventory/${item.id}/sale-price`, { salePriceMinor: 2_000 }, stocked.version);
    await expectRefusal(selling, "POST", "/sales", { memberId, lines: [{ itemId: item.id, quantity: 1 }] });
  });
});
