// Limits for what one person may do alone, and what waits for a second person, on a real PostgreSQL.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/platform/supabase-auth", () => import("./support/fake-auth"));

import type { Body, Client } from "./support/client";
import { useAuthDatabase } from "./support/fake-auth";
import { fakeFetch } from "./support/fake-outside";
import { setUpGym } from "./support/gym";
import { accept, emailOf, invitePerson } from "./support/invite";
import { createTestDatabase, hasTestServer, type TestDatabase } from "./support/test-database";

const password = `Test-${randomBytes(12).toString("base64url")}`;
const today = new Date().toISOString().slice(0, 10);

describe.skipIf(!hasTestServer())("approvals", { timeout: 60_000 }, () => {
  let database: TestDatabase;
  let head: Client;
  let owner: Client;
  let manager: Client;
  let main: string;
  let north: string;
  let monthly: string;
  let yearly: string;

  const join = async (name: string, role: string, branchId: string | null) =>
    (await invitePerson(database, head, password, { name, role, branchId })).client;
  const rules = async (by: Client, body: Body) =>
    by.send(
      "PATCH",
      "/organization",
      { ...body, currentPassword: password },
      {
        "if-match": `"${(await head.ok("GET", "/organization")).version}"`,
      },
    );
  const setLimits = async (...limits: [kind: string, aboveMinor: number][]) => {
    const list = limits.map(([kind, aboveMinor]) => ({ kind, currency: "INR", aboveMinor }));
    expect((await rules(head, { limits: list })).status).toBe(200);
  };
  const decide = (by: Client, id: string, decision = "approve") =>
    by.send("POST", `/approvals/${id}/decision`, { decision, currentPassword: password });
  const approve = async (by: Client, id: string) => {
    const answer = await decide(by, id);
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    return answer.body;
  };
  const waiting = async (by: Client) => (await by.ok("GET", "/approvals")).items as Body[];
  const expense = (by: Client, amountMinor: number) =>
    by.send("POST", "/expenses", { category: "Rent", amountMinor, supplier: "Landlord", expenseDate: today });
  const plan = async (name: string, priceMinor: number): Promise<string> => {
    const { id } = await head.ok("POST", "/plans", {
      name,
      description: "",
      durationDays: 30,
      priceMinor,
      currency: "INR",
      freezeAllowed: true,
      maxFreezeDays: 10,
    });
    const plans = (await head.ok("GET", "/plans")).items as Body[];
    return plans.find((found) => found.id === id)!.versions[0].id;
  };
  const person = (n: number) => ({
    firstName: "Asha",
    lastName: `Rao ${n}`,
    phone: `98123456${10 + n}`,
    email: `asha${n}@example.test`,
    notes: null,
    legacyReference: null,
  });
  const enroll = (by: Client, n: number, discountMinor: number) =>
    by.send("POST", "/enrollments", {
      memberId: null,
      member: person(n),
      planVersionId: monthly,
      startDate: today,
      ...(discountMinor ? { discountMinor, discountReason: "Old friend" } : {}),
    });

  beforeAll(async () => {
    vi.stubEnv("FORGE_APP_SECRET", randomBytes(32).toString("base64url"));
    vi.stubEnv("FORGE_PERMISSIONS", "all");
    vi.stubEnv("FORGE_EMAIL_CODES", "on");
    vi.stubGlobal("fetch", fakeFetch);
    database = await createTestDatabase();
    useAuthDatabase(database);
    ({ owner: head, branchId: main } = await setUpGym(database, password));
    north = (await head.ok("POST", "/branches", { name: "North", timeZone: "Asia/Kolkata", defaultCountryCode: "+91" }))
      .branch.id;
    owner = await join("owner-main", "owner", main);
    manager = await join("manager-main", "manager", main);
    monthly = await plan("Monthly", 200_000);
    yearly = await plan("Yearly", 900_000);
  }, 120_000);

  afterAll(async () => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    await database?.drop();
  });

  it("lets only the Head set limits, and refuses what is not a limit", async () => {
    const organization = await head.ok("GET", "/organization");
    expect(organization).toMatchObject({ limits: [], currencies: ["INR"], approveNewOwners: false });
    const limits = [{ kind: "expense", currency: "INR", aboveMinor: 10 }];
    expect((await rules(owner, { limits })).status).toBe(403);
    expect((await rules(head, { limits: [...limits, ...limits] })).status).toBe(422);
    expect((await rules(head, { limits: [{ ...limits[0], kind: "salary" }] })).status).toBe(422);
    expect((await rules(head, { limits: [{ ...limits[0], aboveMinor: -1 }] })).status).toBe(422);
    expect((await rules(head, { limits })).body).toMatchObject({ limits });
    const { accountSecurity } = await owner.ok("GET", "/alerts");
    expect(accountSecurity.items, "the others hear of it").toContainEqual(
      expect.objectContaining({ action: "organization.rule_changed", personName: "Owner" }),
    );
    await setLimits();
  });

  it("adds up what one person does alone in every branch, and records an approved expense for who asked", async () => {
    await setLimits(["expense", 50_000]);
    const both = await join("owner-both", "owner", null);
    expect((await expense(both, 30_000)).status).toBe(201);
    await both.ok("POST", "/auth/switch-branch", { branchId: north });
    expect((await expense(both, 20_000)).status).toBe(201);
    const third = await expense(both, 10_000);
    expect(third.status, "over the limit together").toBe(202);
    expect(third.body.approval).toMatchObject({
      kind: "expense",
      status: "waiting",
      about: "Rent, Landlord",
      amountMinor: 10_000,
      branchName: "North",
      requestedByMe: true,
      canApprove: false,
    });
    const id = third.body.approval.id as string;
    expect((await decide(both, id)).status, "their own").toBe(403);
    expect((await decide(owner, id)).status, "another branch").toBe(404);
    expect((await head.ok("GET", "/alerts")).approvals.count, "not in this branch").toBe(0);
    await head.ok("POST", "/auth/switch-branch", { branchId: north });
    expect((await head.ok("GET", "/alerts")).approvals).toMatchObject({ count: 1, items: [{ id, kind: "expense" }] });
    expect(await waiting(head)).toMatchObject([{ id, canApprove: true, requestedByName: "owner-both" }]);
    const noPassword = await head.send("POST", `/approvals/${id}/decision`, { decision: "approve" });
    expect(noPassword.status).toBe(403);
    expect((await approve(head, id)).approval).toMatchObject({ status: "approved", decidedByName: "Owner" });
    expect((await decide(head, id)).body.type, "once").toMatch(/approval-decided$/);
    const saved = await database.admin(
      `SELECT u.display_name AS by,e.amount_minor::int AS amount FROM forge.expenses e JOIN forge.users u ON u.id=e.created_by
       WHERE e.branch_id=$1 ORDER BY e.amount_minor`,
      [north],
    );
    expect(saved).toEqual([
      { by: "owner-both", amount: 10_000 },
      { by: "owner-both", amount: 20_000 },
    ]);
    const [row] = await database.admin("SELECT payload FROM forge.approval_requests WHERE id=$1", [id]);
    expect(row).toEqual({ payload: null });
    expect((await head.ok("GET", "/approvals?status=decided")).items).toMatchObject([{ id, status: "approved" }]);
    const log = (await head.ok("GET", "/audit?q=approval.")).items as Body[];
    expect(log.map((entry) => entry.action).sort()).toEqual(["approval.approved", "approval.requested"]);
    await head.ok("POST", "/auth/switch-branch", { branchId: main });
  });

  it("counts two at the same moment one after the other", async () => {
    await setLimits(["expense", 50_000]);
    const answers = await Promise.all([expense(owner, 30_000), expense(owner, 30_000), expense(owner, 30_000)]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([201, 202, 202]);
    for (const { status, body } of answers)
      if (status === 202) expect((await decide(owner, body.approval.id, "decline")).status, "taken back").toBe(200);
    expect(await waiting(head)).toEqual([]);
  });

  it("asks every time in a currency without an amount", async () => {
    const limits = [{ kind: "expense", currency: "USD", aboveMinor: 9_000_000 }];
    expect((await rules(head, { limits })).status).toBe(200);
    const asked = await expense(manager, 100);
    expect(asked.status).toBe(202);
    await decide(manager, asked.body.approval.id, "decline");
  });

  it("refuses the cost of a delivery over the limit and keeps nothing of it", async () => {
    await setLimits(["expense", 1_000]);
    const item = await owner.ok("POST", "/inventory", {
      name: "Water",
      category: "Drinks",
      unit: "bottle",
      reorderThreshold: 1,
      supplier: "Acme",
      unitCostMinor: 100,
    });
    const delivery = await owner.send("POST", `/inventory/${item.id}/movements`, {
      delta: 100,
      cost: { amountMinor: 10_000, supplier: "Acme" },
    });
    expect(delivery.body.type).toMatch(/approval-required$/);
  });

  it("saves a new member whose discount waits, and enrolls them once it is approved", async () => {
    await setLimits(["discount", 20_000]);
    const plain = await enroll(owner, 1, 0);
    expect(plain.status, JSON.stringify(plain.body)).toBe(201);
    expect((await enroll(owner, 1, 0)).status, "the same member again").not.toBe(201);
    const asked = await enroll(owner, 2, 50_000);
    expect(asked.status).toBe(202);
    const { approval, member } = asked.body;
    expect(approval).toMatchObject({
      kind: "discount",
      about: "New membership, Monthly",
      personName: "Asha Rao 2",
      memberId: member.id,
      reason: "Old friend",
    });
    expect((await owner.ok("GET", `/members/${member.id}`)).memberships ?? []).toEqual([]);
    const again = await owner.send("POST", "/enrollments", {
      memberId: member.id,
      planVersionId: monthly,
      startDate: today,
      discountMinor: 60_000,
      discountReason: "More",
    });
    expect(again.body.type, "one at a time").toMatch(/approval-waiting$/);
    await approve(head, approval.id);
    const [invoice] = await database.admin(
      "SELECT total_minor::int AS total FROM forge.invoices WHERE member_id=$1 AND status<>'void'",
      [member.id],
    );
    expect(invoice).toEqual({ total: 150_000 });

    // A renewal and a plan change wait the same way. Nothing changes before.
    const [current] = await database.admin<{ id: string }>("SELECT id FROM forge.memberships WHERE member_id=$1", [
      member.id,
    ]);
    const discount = { discountMinor: 100_000, discountReason: "Loyal" };
    const change = await owner.send("POST", `/memberships/${current!.id}/change-plan`, {
      planVersionId: yearly,
      ...discount,
    });
    expect(change.status, JSON.stringify(change.body)).toBe(202);
    const states = () =>
      database.admin("SELECT status FROM forge.memberships WHERE member_id=$1 ORDER BY created_at,id", [member.id]);
    expect(await states()).toEqual([{ status: "active" }]);
    await approve(head, change.body.approval.id);
    expect(await states()).toEqual([{ status: "cancelled" }, { status: "active" }]);
    const [latest] = await database.admin<{ id: string }>(
      "SELECT id FROM forge.memberships WHERE member_id=$1 AND status='active'",
      [member.id],
    );
    const renewal = await owner.send("POST", `/memberships/${latest!.id}/renew`, {
      planVersionId: monthly,
      ...discount,
    });
    expect(renewal.body.approval).toMatchObject({ about: "Renewal, Monthly", amountMinor: 100_000 });
    await approve(head, renewal.body.approval.id);
    expect(await states()).toEqual([{ status: "cancelled" }, { status: "active" }, { status: "scheduled" }]);
  });

  it("does not carry out what no longer fits", async () => {
    await setLimits(["discount", 0]);
    const asked = await enroll(owner, 3, 10_000);
    const memberId = asked.body.member.id as string;
    await setLimits();
    await owner.ok("POST", "/enrollments", { memberId, planVersionId: monthly, startDate: today });
    const late = await decide(head, asked.body.approval.id);
    expect(late.body.type).toMatch(/membership-overlap$/);
    expect(await waiting(head), "still there, to be declined").toHaveLength(1);
    expect((await decide(head, asked.body.approval.id, "decline")).body.approval.status).toBe("declined");
  });

  it("voids an invoice once a second person agrees", async () => {
    await setLimits(["void", 100_000]);
    const enrolled = await enroll(owner, 4, 0);
    const invoice = enrolled.body.invoice as Body;
    const { version } = await owner.ok("GET", `/invoices/${invoice.id}`);
    const headers = { "if-match": `"${version}"` };
    const asked = await owner.send("POST", `/invoices/${invoice.id}/void`, { reason: "Wrong plan" }, headers);
    expect(asked.status).toBe(202);
    expect(asked.body.approval).toMatchObject({ kind: "void", invoiceId: invoice.id, amountMinor: 200_000 });
    const status = async () => (await owner.ok("GET", `/invoices/${invoice.id}`)).status;
    expect(await status()).not.toBe("void");
    await approve(head, asked.body.approval.id);
    expect(await status()).toBe("void");
  });

  it("asks a second person for a new Owner, and gives the approver the invitation's link", async () => {
    await setLimits();
    await database.admin("UPDATE forge.users SET status='disabled' WHERE email=$1", [emailOf("owner-both")]);
    expect((await rules(head, { approveNewOwners: true })).body.type).toMatch(/no-second-person$/);
    await database.admin("UPDATE forge.users SET status='active' WHERE email=$1", [emailOf("owner-both")]);
    expect((await rules(head, { approveNewOwners: true })).body).toMatchObject({ approveNewOwners: true });

    const managerId = (await manager.ok("GET", "/session")).user.id as string;
    const promote = { userId: managerId, role: "owner", branchId: null, currentPassword: password };
    const asked = await head.send("POST", "/role-assignments", promote);
    expect(asked.status).toBe(202);
    const { id } = asked.body.approval;
    expect(asked.body.approval).toMatchObject({ kind: "owner", about: "Owner", personName: "manager-main" });
    expect((await decide(head, id)).status, "their own").toBe(403);
    expect((await decide(owner, id)).status, "an Owner of one branch").toBe(404);
    expect((await decide(manager, id)).status, "for themself").toBe(404);
    const both = await new (await import("./support/client")).Client(database).signIn(emailOf("owner-both"), password);
    expect(await waiting(both)).toMatchObject([{ id, canApprove: true }]);
    await approve(both, id);
    const roles = await database.admin(
      `SELECT ra.role_key,u.display_name AS by FROM forge.role_assignments ra JOIN forge.users u ON u.id=ra.created_by
       WHERE ra.user_id=$1 AND ra.revoked_at IS NULL AND ra.role_key='owner'`,
      [managerId],
    );
    expect(roles).toEqual([{ role_key: "owner", by: "Owner" }]);

    const invited = await head.send("POST", "/invitations", {
      email: emailOf("owner-new"),
      displayName: "owner-new",
      role: "owner",
      branchId: main,
      currentPassword: password,
    });
    expect(invited.status).toBe(202);
    expect(JSON.stringify(invited.body)).not.toContain("token");
    expect(invited.body.approval.personName).toBe("owner-new");
    const { invitation } = await approve(both, invited.body.approval.id);
    expect(invitation).toMatchObject({ invitation: { createdByName: "Owner" }, emailed: false });
    await accept(database, "owner-new", invitation.token, password);

    const account = await head.send("POST", "/users", {
      email: emailOf("owner-side-door"),
      displayName: "Side",
      role: "owner",
      branchIds: [main],
      password,
      currentPassword: password,
    });
    expect(account.body.type, JSON.stringify(account.body)).toMatch(/approval-required$/);
  });
});
