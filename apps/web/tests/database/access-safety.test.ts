// What keeps access safe once people have it: the history of sign-ins, messages to the account holder, two-step sign-in
// that an organization asks for, a second person for larger refunds, roles that end by themselves, and reviews.
import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/platform/supabase-auth", () => import("./support/fake-auth"));

import { runScheduledJobs } from "@/server/features/scheduled-jobs";
import { Client, type Body } from "./support/client";
import { sentCodes, useAuthDatabase } from "./support/fake-auth";
import { fakeFetch, relayed } from "./support/fake-outside";
import { setUpGym } from "./support/gym";
import { emailOf as email, invitePerson } from "./support/invite";
import { createTestDatabase, hasTestServer, type TestDatabase } from "./support/test-database";
import { totp } from "./support/totp";

const password = `Test-${randomBytes(12).toString("base64url")}`;
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

describe.skipIf(!hasTestServer())("safe access", { timeout: 60_000 }, () => {
  let database: TestDatabase;
  let head: Client;
  let owner: Client;
  let main: string;
  let north: string;
  const join = (name: string, role: string, branchId: string | null) =>
    invitePerson(database, head, password, { name, role, branchId });
  const rowOf = async (name: string): Promise<Body> =>
    ((await head.ok("GET", `/role-assignments?q=${email(name)}`)).items as Body[])[0];
  const change = (by: Client, row: Body, body: Body) =>
    by.send("PATCH", `/role-assignments/${row.id}`, body, { "if-match": `"${row.version}"` });
  const rules = async (by: Client, body: Body) =>
    by.send("PATCH", "/organization", body, { "if-match": `"${(await head.ok("GET", "/organization")).version}"` });
  const jobs = () =>
    runScheduledJobs(new NextRequest("http://localhost:3000/api/internal/scheduled", { method: "POST" }), new Date());

  beforeAll(async () => {
    vi.stubEnv("FORGE_APP_SECRET", randomBytes(32).toString("base64url"));
    vi.stubEnv("FORGE_PERMISSIONS", "all");
    vi.stubEnv("FORGE_EMAIL_CODES", "on");
    vi.stubEnv("FORGE_TRUST_PROXY", "true");
    vi.stubGlobal("fetch", fakeFetch);
    database = await createTestDatabase();
    useAuthDatabase(database);
    ({ owner: head, branchId: main } = await setUpGym(database, password));
    north = (await head.ok("POST", "/branches", { name: "North", timeZone: "Asia/Kolkata", defaultCountryCode: "+91" }))
      .branch.id;
    owner = (await join("owner-main", "owner", main)).client;
  }, 120_000);

  afterAll(async () => {
    vi.unstubAllEnvs();
    await database?.drop();
  });

  it("keeps a history of sign-ins with where they came from, and shows people their own", async () => {
    const { client } = await join("desk", "reception", main);
    const from = { "x-forwarded-for": "203.0.113.7" };
    const wrong = await client.send("POST", "/auth/login", { email: email("desk"), password: "not-it-at-all" }, from);
    expect(wrong.status).toBe(401);
    const { activity } = await client.ok("GET", "/me/account");
    expect(activity.slice(0, 2)).toMatchObject([
      { action: "auth.sign_in_failed", ipAddress: "203.0.113.7", locked: false, byMe: false },
      { action: "auth.signed_in", method: "password", byMe: true },
    ]);
    const [entry] = (await head.ok("GET", "/audit?q=sign_in_failed")).items as Body[];
    expect(entry).toMatchObject({ ipAddress: "203.0.113.7", branchId: main, branchName: "Main", actorUserId: null });
  });

  it("tells the management who became an Owner by accepting an invitation", async () => {
    const { accountSecurity } = await head.ok("GET", "/alerts");
    expect(accountSecurity.items).toContainEqual(
      expect.objectContaining({ action: "role.assigned", role: "owner", personName: "owner-main" }),
    );
  });

  it("tells the holder and the management when an account is locked", async () => {
    await join("locked", "reception", main);
    const visitor = new Client(database);
    await visitor.ok("GET", "/session");
    for (let tries = 0; tries < 12; tries += 1)
      await visitor.send("POST", "/auth/login", { email: email("locked"), password: "not-it-at-all" });
    const { accountSecurity } = await head.ok("GET", "/alerts");
    expect(accountSecurity.items).toContainEqual(
      expect.objectContaining({ action: "auth.sign_in_failed", personName: "locked" }),
    );
    const queued = await database.admin(
      `SELECT r.payload_json->>'event' AS event FROM forge.reminder_jobs r WHERE r.recipient=$1 AND r.member_id IS NULL`,
      [email("locked")],
    );
    expect(queued.filter((row) => row.event === "auth.locked")).toHaveLength(1);
  });

  it("emails invitations and account notices through the branch's gateway, and says when it has none", async () => {
    expect((await join("no-gateway", "reception", main)).invitation.emailed).toBe(false);
    await head.ok("PUT", "/integrations/providers/messaging", {
      provider: "relay",
      enabled: true,
      endpointUrl: "https://relay.example.com/send",
      secret: randomBytes(24).toString("base64url"),
      config: {},
    });
    relayed.length = 0;
    const { invitation, client } = await join("mailed", "reception", main);
    expect(invitation.emailed).toBe(true);
    expect(relayed).toMatchObject([
      {
        recipient: email("mailed"),
        templateKey: "staff_invitation",
        payload: { roleName: "Receptionist", branchName: "Main", link: expect.stringContaining(invitation.token) },
      },
    ]);
    // Its secret is kept nowhere.
    const kept = await database.admin("SELECT 1 FROM forge.reminder_jobs WHERE payload_json::text LIKE '%'||$1||'%'", [
      invitation.token,
    ]);
    expect(kept).toEqual([]);

    const next = `New-${randomBytes(12).toString("base64url")}`;
    await client.ok("POST", "/auth/change-password", { currentPassword: password, newPassword: next });
    await database.admin("UPDATE forge.reminder_jobs SET created_at=now()-interval '2 days' WHERE recipient=$1", [
      email("locked"),
    ]);
    relayed.length = 0;
    await jobs();
    const told = relayed.filter((message) => message.templateKey === "account_notice");
    expect(told).toContainEqual(
      expect.objectContaining({
        recipient: email("mailed"),
        payload: expect.objectContaining({ event: "user.password_changed" }),
      }),
    );
    expect(told.map((message) => message.recipient)).not.toContain(email("locked"));
  });

  it("asks a second person for refunds above the limit", async () => {
    const limits = [{ kind: "refund", currency: "INR", aboveMinor: 50_000 }];
    const limit = (await rules(head, { limits })).body;
    expect(limit.type, "needs the Head's password").toMatch(/step-up|password/);
    expect((await rules(owner, { limits: [], currentPassword: password })).status).toBe(403);
    const set = await rules(head, { limits, currentPassword: password });
    expect(set.body).toMatchObject({ limits, requireTwoStep: false });

    await database.admin(
      `INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,status,version,created_at,allow_duplicate_phone)
       VALUES ('mem_1',$1,'M-1','Asha','Rao','active',1,now(),false)`,
      [main],
    );
    await database.admin(
      `INSERT INTO forge.payments (id,branch_id,member_id,amount_minor,currency,method,received_at,recorded_by,created_at)
       SELECT 'pay_'||n,$1,'mem_1',100000,'INR','cash',now(),'test',now() FROM generate_series(1,3) n`,
      [main],
    );
    const refund = (payment: string, amountMinor: number) =>
      owner.send("POST", `/payments/${payment}/refunds`, {
        amountMinor,
        reason: "Left the city",
        deallocations: [],
        currentPassword: password,
      });
    const decide = (by: Client, id: string, body: Body) => by.send("POST", `/refund-requests/${id}/decision`, body);
    const approve = { decision: "approve", currentPassword: password };

    expect((await refund("pay_1", 40_000)).status, "small enough").toBe(201);
    // Together with the first one it is more than one person may give back alone.
    const second = await refund("pay_2", 20_000);
    expect(second.status).toBe(202);
    expect(second.body).toMatchObject({ status: "awaiting_approval", requestedByName: "owner-main" });
    expect((await refund("pay_2", 10_000)).body.type).toMatch(/refund-in-progress$/);
    expect((await owner.ok("GET", "/payments/pay_2")).refundedMinor, "nothing given back yet").toBe(0);

    expect((await owner.ok("GET", "/alerts")).approvals.count, "not their own to approve").toBe(0);
    expect((await head.ok("GET", "/alerts")).approvals.items).toMatchObject([
      { id: second.body.id, kind: "refund", amountMinor: 20_000, requestedByName: "owner-main" },
    ]);
    expect((await decide(owner, second.body.id, approve)).status, "their own").toBe(403);
    expect((await decide(head, second.body.id, { decision: "approve" })).status, "without a password").toBe(403);
    expect((await decide(head, second.body.id, approve)).body).toMatchObject({
      status: "processed",
      decidedByName: "Owner",
    });
    expect((await decide(head, second.body.id, approve)).body.type, "once").toMatch(/refund-decided$/);
    const page = await head.ok("GET", "/payments/pay_2");
    expect(page).toMatchObject({ refundedMinor: 20_000, refundRequests: [{ requestedByMe: false }] });
    const [stored] = await database.admin(
      "SELECT created_by<>approved_by AS two FROM forge.refunds WHERE payment_id='pay_2'",
    );
    expect(stored?.two).toBe(true);

    const third = (await refund("pay_3", 60_000)).body.id as string;
    expect((await decide(owner, third, { decision: "decline" })).body.status, "taken back").toBe("declined");
    const fourth = (await refund("pay_3", 60_000)).body.id as string;
    expect((await decide(head, fourth, { decision: "decline" })).body.status).toBe("declined");
    expect((await head.ok("GET", "/payments/pay_3")).refundedMinor).toBe(0);
    await rules(head, { limits: [], currentPassword: password });
    expect((await refund("pay_3", 60_000)).status, "no limit").toBe(201);
  });

  it("ends a role after its last day, and at once", async () => {
    const { client } = await join("temporary", "reception", main);
    const row = await rowOf("temporary");
    expect((await change(head, row, { lastDay: day(-3), currentPassword: password })).status, "in the past").toBe(422);
    expect((await change(head, row, { lastDay: day(5) })).status, "without a password").toBe(403);
    const limited = await change(head, row, { lastDay: day(5), currentPassword: password });
    expect(new Date(limited.body.expiresAt).toISOString().slice(0, 10)).toBe(day(5));
    const own = await rowOf("owner");
    expect((await change(owner, own, { lastDay: day(5), currentPassword: password })).status).toBe(403);

    await client.ok("GET", "/members");
    await database.admin("UPDATE forge.role_assignments SET expires_at=now()-interval '1 second' WHERE id=$1", [
      row.id,
    ]);
    expect((await client.send("GET", "/members")).status, "before the job has run").toBe(403);
    await jobs();
    expect(await rowOf("temporary")).toBeUndefined();
    expect((await client.send("GET", "/members")).status).toBe(401);
    const log = (await head.ok("GET", "/audit?q=role.expired")).items as Body[];
    expect(log).toMatchObject([{ actorUserId: null }]);
  });

  it("asks for a review of a role after 90 days, and remembers who confirmed it", async () => {
    await join("long-standing", "reception", main);
    const due = async () =>
      ((await head.ok("GET", "/role-assignments?review=due")).items as Body[]).map((item) => item.displayName);
    expect(await due()).toEqual([]);
    const row = await rowOf("long-standing");
    await database.admin("UPDATE forge.role_assignments SET created_at=now()-interval '91 days' WHERE id=$1", [row.id]);
    expect(await due()).toEqual(["long-standing"]);
    expect((await change(head, row, { reviewed: true })).body.reviewedAt).toBeTruthy();
    expect(await due()).toEqual([]);
  });

  it("shows the log of every branch to those who may read it there", async () => {
    await head.ok("POST", "/branches/switch", { branchId: north }).catch(() => undefined);
    const branches = async (by: Client, scope: string) =>
      new Set(((await by.ok("GET", `/audit?limit=100${scope}`)).items as Body[]).map((item) => item.branchId));
    await join("manager-north", "manager", north);
    await database.admin(
      `INSERT INTO forge.audit_events (id,occurred_at,actor_role,action,entity_type,entity_id,branch_id,request_id,metadata)
       VALUES ('aud_north',now(),'system','test.north','branch','north',$1,'t','{}')`,
      [north],
    );
    expect(await branches(head, "&scope=organization")).toEqual(new Set([main, north]));
    expect(await branches(owner, "&scope=organization"), "one branch is all they have").toEqual(new Set([main]));
    expect(await branches(owner, "")).toEqual(new Set([main]));
  });

  it("asks the people who run the organization for two-step sign-in, once its Head has it", async () => {
    const on = { requireTwoStep: true, currentPassword: password };
    expect((await rules(head, on)).body.type).toMatch(/two-step-first$/);
    const protect = async (client: Client) => {
      const { secretBase32 } = await client.ok("POST", "/auth/mfa/setup", { currentPassword: password });
      return (await client.ok("POST", "/auth/mfa/verify", { code: totp(secretBase32) })).recoveryCodes as string[];
    };
    const codes = await protect(head);
    const { client: desk } = await join2("desk-later", codes[0]!);
    expect((await rules(head, on)).status, "the password alone").toBe(403);
    expect((await rules(head, { ...on, recoveryCode: codes[1] })).body.requireTwoStep).toBe(true);
    expect((await head.ok("GET", "/organization")).withoutTwoStep).toBeGreaterThan(0);

    expect((await owner.ok("GET", "/session")).twoStepSetupRequired).toBe(true);
    const refused = await owner.send("GET", "/members");
    expect([refused.status, refused.body.type]).toEqual([403, expect.stringMatching(/two-step-setup-required$/)]);
    expect((await owner.ok("GET", "/me/account")).twoStepRequired).toBe(true);
    expect((await desk.ok("GET", "/session")).twoStepSetupRequired, "the desk is not asked").toBe(false);
    await desk.ok("GET", "/members");

    const own = await protect(owner);
    expect((await owner.ok("GET", "/session")).twoStepSetupRequired).toBe(false);
    await owner.ok("GET", "/members");
    const off = await owner.send("POST", "/auth/mfa/disable", { currentPassword: password, recoveryCode: own[0] });
    expect(off.body.type).toMatch(/two-step-required$/);
  });

  /** As `join`, by a Head who has two-step sign-in. */
  async function join2(name: string, recoveryCode: string) {
    const invitation = await head.ok("POST", "/invitations", {
      email: email(name),
      displayName: name,
      role: "reception",
      branchId: main,
      currentPassword: password,
      recoveryCode,
    });
    const visitor = new Client(database);
    await visitor.ok("GET", "/session");
    await visitor.ok("POST", "/auth/invitations/lookup", { token: invitation.token, sendCode: true });
    const code = sentCodes.get(`email:${email(name)}`);
    await visitor.ok("POST", "/auth/invitations/accept", { token: invitation.token, password, code });
    return { client: await new Client(database).signIn(email(name), password) };
  }
});
