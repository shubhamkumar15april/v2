// The organization with its roles in force: who may give what to whom, that nobody gets further than they were given,
// that one organization never reaches another, and that a change counts from the person's next request.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/platform/supabase-auth", () => import("./support/fake-auth"));

import { Client, type Body } from "./support/client";
import { sentCodes, useAuthDatabase } from "./support/fake-auth";
import { fakeFetch } from "./support/fake-outside";
import { setUpGym } from "./support/gym";
import { createTestDatabase, hasTestServer, type TestDatabase } from "./support/test-database";
import { totp } from "./support/totp";

const password = `Test-${randomBytes(12).toString("base64url")}`;
const other = `New-${randomBytes(12).toString("base64url")}`;

describe.skipIf(!hasTestServer())("roles and assignments", { timeout: 60_000 }, () => {
  let database: TestDatabase;
  let head: Client;
  let main: string;
  let north: string;
  const people = new Map<string, Client>();
  const email = (name: string) => `${name}@example.test`;

  const invite = (by: Client, name: string, role: string, branchId: string | null) =>
    by.send("POST", "/invitations", {
      email: email(name),
      displayName: name,
      role,
      branchId,
      currentPassword: password,
    });

  /** Opens an invitation link as somebody who is not signed in, and answers with what they are told and may send. */
  async function openLink(token: string) {
    const visitor = new Client(database);
    await visitor.ok("GET", "/session");
    const look = (more: Body = {}) => visitor.send("POST", "/auth/invitations/lookup", { token, ...more });
    const accept = (more: Body) => visitor.send("POST", "/auth/invitations/accept", { token, ...more });
    return { visitor, look, accept };
  }

  /** Accepts as the invited person, who reads the code in their own mail when the account is new. */
  async function accept(token: string, secret = password) {
    const link = await openLink(token);
    const { body } = await link.look({ sendCode: true });
    const code = body.hasAccount === false ? sentCodes.get(`email:${body.email}`) : null;
    return link.accept({ password: secret, code });
  }

  /** Somebody invited, joined and signed in. */
  async function join(by: Client, name: string, role: string, branchId: string | null): Promise<Client> {
    const { status, body } = await invite(by, name, role, branchId);
    expect(status, JSON.stringify(body)).toBe(201);
    expect((await accept(body.token)).status).toBe(200);
    const client = await new Client(database).signIn(email(name), password);
    people.set(name, client);
    return client;
  }

  const idOf = async (name: string): Promise<string> =>
    ((await head.ok("GET", `/role-assignments?q=${email(name)}`)).items as Body[])[0].userId;
  const assignmentOf = async (name: string, by = head): Promise<Body> =>
    ((await by.ok("GET", `/role-assignments?q=${email(name)}`)).items as Body[])[0];
  const give = (by: Client, userId: string, role: string, branchId: string | null) =>
    by.send("POST", "/role-assignments", { userId, role, branchId, currentPassword: password });
  const end = (by: Client, id: string) =>
    by.send("POST", `/role-assignments/${id}/revoke`, { currentPassword: password });
  const change = (by: Client, row: Body, permissions: Body) =>
    by.send(
      "PATCH",
      `/role-assignments/${row.id}`,
      { permissions, currentPassword: password },
      { "if-match": `"${row.version}"` },
    );

  beforeAll(async () => {
    vi.stubEnv("FORGE_APP_SECRET", randomBytes(32).toString("base64url"));
    vi.stubEnv("FORGE_PERMISSIONS", "all");
    vi.stubEnv("FORGE_EMAIL_CODES", "on");
    vi.stubGlobal("fetch", fakeFetch);
    database = await createTestDatabase();
    useAuthDatabase(database);
    ({ owner: head } = await setUpGym(database, password));
    main = (await head.ok("GET", "/session")).branchId;
    north = (await head.ok("POST", "/branches", { name: "North", timeZone: "Asia/Kolkata", defaultCountryCode: "+91" }))
      .branch.id;
    await join(head, "owner-all", "owner", null);
    await join(head, "owner-main", "owner", main);
    await join(head, "manager-main", "manager", main);
    await join(head, "manager-north", "manager", north);
    await join(head, "desk-main", "reception", main);
  }, 120_000);

  afterAll(async () => {
    vi.unstubAllEnvs();
    await database?.drop();
  });

  /** Which branches' logs hold these entries, newest first. */
  const loggedIn = async (action: string, entityId: string) =>
    (
      await database.admin<{ branch_id: string }>(
        "SELECT branch_id FROM forge.audit_events WHERE action=$1 AND entity_id=$2 ORDER BY occurred_at DESC",
        [action, entityId],
      )
    ).map((row) => row.branch_id);

  it("opens with the organization, its people and what one may give", async () => {
    const page = await head.ok("GET", "/organization?include=assignments,invitations");
    expect(page.canRename).toBe(true);
    expect(page.rolesReady).toBe(true);
    expect(page.emailCodes).toBe(true);
    expect(page.branches.map((b: Body) => b.id)).toEqual([main, north]);
    expect(page.assignable.map((a: Body) => a.role)).toEqual(["org_head", "owner", "manager", "reception"]);
    expect(page.included.assignments.items).toHaveLength(6);
    expect(page.included.invitations.items).toEqual([]);

    const manager = await people.get("manager-main")!.ok("GET", "/organization?include=assignments");
    expect(manager.canRename).toBe(false);
    expect(manager.branches.map((b: Body) => b.id)).toEqual([main]);
    expect(manager.assignable).toEqual([
      { role: "reception", roleName: "Receptionist", everywhere: false, branchIds: [main] },
    ]);
    // Nobody of the other branch is in it.
    const names = manager.included.assignments.items.map((row: Body) => row.displayName);
    expect(names).not.toContain("manager-north");
    expect((await people.get("desk-main")!.send("GET", "/organization")).status).toBe(403);
  });

  it("signs an invited person in with the role and only the branches it is for", async () => {
    const session = await people.get("manager-main")!.ok("GET", "/session?include=branches");
    expect(session.user.roles).toEqual([{ key: "manager", name: "Manager" }]);
    expect(session.included.branches.items.map((b: Body) => b.id)).toEqual([main]);
    expect((await people.get("manager-main")!.send("POST", "/auth/switch-branch", { branchId: north })).status).toBe(
      403,
    );
    expect((await people.get("owner-main")!.send("POST", "/auth/switch-branch", { branchId: north })).status).toBe(403);
    expect((await people.get("owner-all")!.send("POST", "/auth/switch-branch", { branchId: north })).status).toBe(200);
    await people.get("owner-all")!.ok("POST", "/auth/switch-branch", { branchId: main });
  });

  it("lets nobody give a role above their own or outside their branches", async () => {
    const desk = await idOf("desk-main");
    const refused: [string, string, string | null][] = [
      ["owner-all", "org_head", null],
      ["owner-all", "owner", null],
      ["owner-all", "owner", main],
      ["owner-main", "manager", north],
      ["owner-main", "manager", null],
      ["manager-main", "manager", main],
      ["manager-main", "owner", main],
      ["manager-main", "reception", north],
      ["desk-main", "reception", main],
    ];
    for (const [name, role, branchId] of refused) {
      const by = people.get(name)!;
      const label = `${name} gives ${role} in ${branchId}`;
      expect((await give(by, desk, role, branchId)).status, label).toBe(403);
      expect((await invite(by, "stranger", role, branchId)).status, label).toBe(403);
    }
    expect((await invite(people.get("manager-main")!, "desk-new", "reception", main)).status).toBe(201);
    expect((await invite(people.get("owner-main")!, "manager-new", "manager", main)).status).toBe(201);
  });

  it("keeps everybody away from their own assignments and from those above them", async () => {
    const own = await assignmentOf("owner-all");
    expect((await end(people.get("owner-all")!, own.id)).status).toBe(403);
    expect((await give(people.get("owner-all")!, own.userId, "manager", null)).status).toBe(403);
    const headRow = ((await head.ok("GET", "/role-assignments?role=org_head")).items as Body[])[0];
    expect((await end(people.get("owner-all")!, headRow.id)).status).toBe(403);
    expect((await end(head, headRow.id)).status).toBe(403);
    expect((await end(people.get("manager-main")!, (await assignmentOf("owner-main")).id)).status).toBe(403);
    // Another branch's assignment is not even there.
    expect((await end(people.get("manager-main")!, (await assignmentOf("manager-north")).id)).status).toBe(404);
  });

  it("switches a permission on for one person, from their next request", async () => {
    const manager = people.get("manager-main")!;
    expect((await manager.send("GET", "/audit")).status).toBe(403);
    // Owners may do this only once somebody lets them.
    const row = await assignmentOf("manager-main");
    expect((await change(people.get("owner-all")!, row, { "audit.read": true })).status).toBe(403);
    const changed = await change(head, row, { "audit.read": true });
    expect(changed.body.permissions).toEqual({ "audit.read": true });
    expect((await manager.send("GET", "/audit")).status).toBe(200);
    expect((await change(head, row, { "audit.read": null })).status, "the old version").toBe(412);
    expect((await change(head, changed.body, { "audit.read": null })).body.permissions).toEqual({});
    expect((await manager.send("GET", "/audit")).status).toBe(403);
  });

  it("delegates that right, but nothing the person lacks and nothing fixed", async () => {
    const owner = await assignmentOf("owner-main");
    const allowed = await change(head, owner, { "roles.permissions": true, "roles.assign_manager": true });
    expect(allowed.status).toBe(200);
    const by = people.get("owner-main")!;
    const manager = await assignmentOf("manager-main", by);
    expect(manager.canChangePermissions).toBe(true);
    expect((await change(by, manager, { "payments.refund": true })).status).toBe(200);
    // Take refunds from the Owner: they can no longer hand them on.
    await change(head, allowed.body, { "payments.refund": false });
    const again = await assignmentOf("manager-main", by);
    const latest = (await change(by, again, { "payments.refund": null })).body;
    expect(latest.permissions).toEqual({});
    expect((await change(by, latest, { "payments.refund": true })).status).toBe(403);
    expect((await change(head, latest, { "members.read": false })).status, "a fixed permission").toBe(422);
    expect((await change(head, latest, { "organization.manage": true })).status, "not a manager's").toBe(422);
    expect((await change(head, latest, { "no.such": true })).status).toBe(422);
  });

  it("asks for the password before every change", async () => {
    const row = await assignmentOf("desk-main");
    const wrong = { currentPassword: "wrong-password-here" };
    expect((await head.send("POST", `/role-assignments/${row.id}/revoke`, {})).body.type).toMatch(/step-up-required$/);
    expect((await head.send("POST", `/role-assignments/${row.id}/revoke`, wrong)).status).toBe(403);
    expect((await assignmentOf("desk-main")).id).toBe(row.id);
  });

  it("gives one person different roles in different branches", async () => {
    const desk = people.get("desk-main")!;
    const userId = await idOf("desk-main");
    expect((await give(head, userId, "manager", north)).status).toBe(201);
    expect((await give(head, userId, "manager", north)).body.type).toMatch(/already-assigned$/);
    expect((await desk.send("GET", "/users")).status, "still the desk in Main").toBe(403);
    await desk.ok("POST", "/auth/switch-branch", { branchId: north });
    expect((await desk.ok("GET", "/session")).user.role).toBe("manager");
    expect((await desk.send("GET", "/users")).status).toBe(200);
    // Nor does a manager's right in North reach Main.
    expect((await invite(desk, "somebody", "reception", main)).status).toBe(403);
    const north2 = ((await head.ok("GET", `/role-assignments?q=desk-main&branchId=${north}`)).items as Body[])[0];
    expect((await end(head, north2.id)).status).toBe(200);
    expect((await desk.ok("GET", "/session")).branchId, "back where they still work").toBe(main);
  });

  it("compares, and lists the accounts of, only the branches where the person may", async () => {
    const both = await join(head, "owner-and-desk", "owner", main);
    const userId = await idOf("owner-and-desk");
    const compared = async (by: Client) =>
      ((await by.ok("GET", "/branches/overview")).items as Body[]).map((row) => row.branchId).sort();
    const listed = async (by: Client) =>
      ((await by.ok("GET", "/users?scope=all&limit=100")).items as Body[]).map((row) => row.email);
    expect((await give(head, userId, "reception", north)).status).toBe(201);
    expect(await compared(both)).toEqual([main]);
    expect(await listed(both)).not.toContain(email("manager-north"));
    expect(await listed(both)).toContain(email("manager-main"));
    expect(await compared(people.get("owner-all")!)).toEqual([main, north].sort());
    expect(await compared(head)).toEqual([main, north].sort());
    // As an Owner there too, both are theirs to compare.
    expect((await give(head, userId, "owner", north)).status).toBe(201);
    expect(await compared(both)).toEqual([main, north].sort());
    expect(await listed(both)).toContain(email("manager-north"));
  });

  it("writes a role change into the log of the branch it is for", async () => {
    // The Head works in Main all along.
    const { invitation } = (await invite(head, "north-logged", "reception", north)).body;
    expect(await loggedIn("invitation.created", invitation.id)).toEqual([north]);
    await head.ok("POST", `/invitations/${invitation.id}/revoke`);
    expect(await loggedIn("invitation.revoked", invitation.id)).toEqual([north]);

    await join(head, "logged", "reception", main);
    const userId = await idOf("logged");
    const given = await give(head, userId, "manager", north);
    expect(given.status).toBe(201);
    const changed = await change(head, given.body, { "audit.read": true });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect((await end(head, given.body.id)).status).toBe(200);
    for (const action of ["role.assigned", "role.permissions_changed", "role.revoked"])
      expect(await loggedIn(action, userId), action).toEqual([north]);
    // The branch's own people read it there.
    const seen = (await people.get("manager-north")!.send("GET", "/audit")).status;
    expect(seen, "only once somebody lets them").toBe(403);

    // The same through Accounts, where a person's branches are set in one go.
    const account = ((await head.ok("GET", "/users?scope=all&q=logged@")).items as Body[])[0];
    const moved = await head.send(
      "PUT",
      `/users/${userId}/branches`,
      { branchIds: [main, north], currentPassword: password },
      { "if-match": `"${account.version}"` },
    );
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(await loggedIn("role.assigned", userId)).toEqual([north, north]);
  });

  it("signs somebody out for good when their last role ends", async () => {
    const leaver = await join(head, "leaver", "reception", main);
    expect((await leaver.send("GET", "/overview")).status).toBe(200);
    expect((await end(head, (await assignmentOf("leaver")).id)).status).toBe(200);
    expect((await leaver.send("GET", "/overview")).status).toBe(401);
    const back = new Client(database);
    await back.ok("GET", "/session");
    expect((await back.send("POST", "/auth/login", { email: email("leaver"), password })).status).toBe(403);
  });

  it("keeps an Organization Head", async () => {
    const second = await join(head, "head-two", "org_head", null);
    const rows = (await second.ok("GET", "/role-assignments?role=org_head")).items as Body[];
    const first = rows.find((row) => !row.own);
    await database.admin("UPDATE forge.users SET status='disabled' WHERE email=$1", [email("head-two")]);
    await database.admin("UPDATE forge.users SET status='active' WHERE email=$1", [email("head-two")]);
    // The second may end the first, and is then the last one.
    expect(first.canEnd).toBe(true);
    const mine = rows.find((row) => row.own);
    expect((await end(head, mine.id)).status).toBe(200);
    expect((await second.send("GET", "/organization")).status).toBe(401);
  });

  it("hands the Head's role to somebody else in one step, and never leaves it empty", async () => {
    const heads = async () =>
      ((await head.ok("GET", "/role-assignments?role=org_head")).items as Body[]).map((row) => row.email);
    const [before] = await heads();
    const next = people.get("owner-all")!;
    const nextId = await idOf("owner-all");
    const hand = (by: Client, userId: string, body: Body) =>
      by.send("POST", "/role-assignments", { userId, role: "org_head", currentPassword: password, ...body });
    expect((await hand(head, nextId, { handOver: true, currentPassword: "wrong" })).status).toBe(403);
    expect((await hand(head, nextId, { handOver: "yes" })).status).toBe(422);
    expect((await hand(head, nextId, { handOver: true, role: "owner" })).status).toBe(422);
    expect((await hand(next, await idOf("manager-main"), { handOver: true })).status, "an Owner").toBe(403);
    expect(await heads()).toEqual([before]);

    expect((await hand(head, nextId, { handOver: true })).status).toBe(201);
    expect(await heads()).toEqual([email("owner-all")]);
    const me = (await head.ok("GET", "/session")).user;
    expect(me.roles).toEqual([{ key: "owner", name: "Owner" }]);
    expect(me.permissions).not.toContain("roles.assign_owner");
    expect((await hand(head, await idOf("manager-main"), { handOver: true })).status, "no longer theirs").toBe(403);
    const trail = await database.admin(
      "SELECT action FROM forge.audit_events WHERE action LIKE 'role.%' AND metadata->>'role'='org_head' ORDER BY occurred_at DESC,action LIMIT 2",
    );
    expect(trail.map((row) => row.action).sort()).toEqual(["role.assigned", "role.revoked"]);

    // And back, for the tests below.
    const first = ((await next.ok("GET", `/role-assignments?q=${before}`)).items as Body[])[0].userId;
    expect((await hand(next, first, { handOver: true })).status).toBe(201);
    expect(await heads()).toEqual([before]);
  });

  it("closes an invitation once it is used, withdrawn, late or its sender may no longer give it", async () => {
    const visitor = new Client(database);
    await visitor.ok("GET", "/session");
    const look = async (token: string) => (await visitor.send("POST", "/auth/invitations/lookup", { token })).status;
    expect(await look("x".repeat(43))).toBe(404);

    const used = (await invite(head, "used", "reception", main)).body;
    expect(await look(used.token)).toBe(200);
    expect((await accept(used.token)).status).toBe(200);
    expect(await look(used.token)).toBe(404);
    expect((await accept(used.token)).status).toBe(404);

    const withdrawn = (await invite(head, "withdrawn", "reception", main)).body;
    expect((await invite(head, "withdrawn", "reception", main)).body.type).toMatch(/already-invited$/);
    expect(
      (await people.get("manager-north")!.send("POST", `/invitations/${withdrawn.invitation.id}/revoke`)).status,
    ).toBe(404);
    await head.ok("POST", `/invitations/${withdrawn.invitation.id}/revoke`);
    expect(await look(withdrawn.token)).toBe(404);

    const late = (await invite(head, "late", "reception", main)).body;
    await database.admin("UPDATE forge.invitations SET expires_at=now()-interval '1 minute' WHERE id=$1", [
      late.invitation.id,
    ]);
    expect(await look(late.token)).toBe(404);
    expect((await invite(head, "late", "reception", main)).status, "a new one may be sent").toBe(201);

    const manager = await join(head, "manager-leaving", "manager", main);
    const orphan = (await invite(manager, "orphan", "reception", main)).body;
    expect(await look(orphan.token)).toBe(200);
    await end(head, (await assignmentOf("manager-leaving")).id);
    expect(await look(orphan.token)).toBe(404);
  });

  it("lets only somebody who reads the invited address set the password", async () => {
    const address = email("newcomer");
    const { token, invitation } = (await invite(head, "newcomer", "reception", main)).body;
    // Whoever holds the link, its sender for one, sees that a code is needed and never gets it.
    const holder = await openLink(token);
    expect((await holder.look()).body).toMatchObject({ hasAccount: false, emailCodes: true });
    expect(sentCodes.has(`email:${address}`), "opening the link sends nothing").toBe(false);
    const take = (more: Body) => holder.accept({ password: other, ...more });
    expect((await take({})).status).toBe(422);
    expect((await take({ code: "000000" })).status, "no code was sent").toBe(401);
    expect((await holder.look({ sendCode: "yes" })).status).toBe(422);
    const asked = await holder.look({ sendCode: true });
    expect(asked.status).toBe(200);
    expect(JSON.stringify(asked.body)).not.toContain(sentCodes.get(`email:${address}`)!);
    expect((await take({ code: "000000" })).status).toBe(401);
    const visitor = new Client(database);
    await visitor.ok("GET", "/session");
    expect((await visitor.send("POST", "/auth/login", { email: address, password: other })).status).toBe(401);
    expect(await database.admin("SELECT 1 FROM forge.users WHERE email=$1", [address])).toEqual([]);

    // An unfinished attempt is in nobody's way: not of a second invitation, and not of the right code.
    await head.ok("POST", `/invitations/${invitation.id}/revoke`);
    const again = (await invite(head, "newcomer", "reception", main)).body;
    const invited = await openLink(again.token);
    await invited.look({ sendCode: true });
    const code = sentCodes.get(`email:${address}`)!;
    expect((await invited.accept({ password: "short", code })).status, "before the code is spent").toBe(422);
    expect((await invited.accept({ password, code })).status).toBe(200);
    const client = await new Client(database).signIn(address, password);
    expect((await client.ok("GET", "/me/account")).emailVerifiedAt).toBeTruthy();
    expect((await client.ok("GET", "/session")).user.role).toBe("reception");
  });

  it("stops guessing the code, however many invitations there are", async () => {
    const { token } = (await invite(head, "guess-join", "reception", main)).body;
    const link = await openLink(token);
    await link.look({ sendCode: true });
    const code = sentCodes.get(`email:${email("guess-join")}`)!;
    link.visitor.limits = true;
    const guess = (value: string) => link.accept({ password: other, code: value });
    for (let i = 0; i < 5; i++) expect((await guess("000000")).status).toBe(401);
    expect((await guess(code)).status, "too many in a minute").toBe(429);
    // Spread over a day, they still add up.
    await database.admin("UPDATE forge.auth_throttles SET minute=minute-interval '1 hour',attempts=11");
    await database.admin(
      "INSERT INTO forge.auth_throttles (bucket,minute,attempts) SELECT bucket,minute-interval '1 hour',10 FROM forge.auth_throttles",
    );
    const last = await guess(code);
    expect([last.status, last.body.detail]).toEqual([429, expect.stringMatching(/tomorrow/)]);
    await database.admin("UPDATE forge.auth_throttles SET minute=minute-interval '1 day'");
    expect((await guess(code)).status, "a day later").toBe(200);
  });

  it("lets an Owner make the login for somebody whose invitation was never finished", async () => {
    const { token } = (await invite(head, "half-way", "reception", main)).body;
    await (await openLink(token)).look({ sendCode: true });
    const made = await head.send("POST", "/users", {
      email: email("half-way"),
      displayName: "Half Way",
      role: "reception",
      currentPassword: password,
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    await new Client(database).signIn(email("half-way"), made.body.temporaryPassword);
  });

  it("adds a role to an account that exists only with that account's password", async () => {
    const { token } = (await invite(head, "manager-north", "reception", main)).body;
    const visitor = new Client(database);
    await visitor.ok("GET", "/session");
    expect((await visitor.ok("POST", "/auth/invitations/lookup", { token })).hasAccount).toBe(true);
    expect((await accept(token, other)).status).toBe(401);
    expect((await accept(token)).status).toBe(200);
    const session = await people.get("manager-north")!.ok("GET", "/session?include=branches");
    expect(session.included.branches.items.map((b: Body) => b.id).sort()).toEqual([main, north].sort());
  });

  it("never reaches another organization", async () => {
    await database.admin("INSERT INTO forge.organizations (id,name) VALUES ('org_two','Second gym')");
    await database.admin(
      `INSERT INTO forge.branches (id,name,time_zone,currency,default_country_code,financial_year_start_month,is_default,version,created_at,organization_id)
       VALUES ('br_two','Elsewhere','Asia/Kolkata','INR','+91',4,false,1,now(),'org_two')`,
    );
    await join(head, "traveller", "manager", main);
    const userId = await idOf("traveller");
    // Moved by the other organization: its Head is theirs alone.
    await database.admin("INSERT INTO forge.organization_memberships (organization_id,user_id) VALUES ('org_two',$1)", [
      userId,
    ]);
    await database.admin(
      "INSERT INTO forge.role_assignments (id,organization_id,user_id,role_key) VALUES ('ras_two','org_two',$1,'org_head')",
      [userId],
    );
    await database.admin("INSERT INTO forge.user_branches (user_id,branch_id) VALUES ($1,'br_two')", [userId]);
    const traveller = people.get("traveller")!;
    await traveller.ok("POST", "/auth/switch-branch", { branchId: "br_two" });
    const page = await traveller.ok("GET", "/organization?include=assignments");
    expect(page.name).toBe("Second gym");
    expect(page.branches.map((b: Body) => b.id)).toEqual(["br_two"]);
    expect(page.included.assignments.items.map((row: Body) => row.id)).toEqual(["ras_two"]);
    const mainRow = await assignmentOf("desk-main");
    expect((await end(traveller, mainRow.id)).status).toBe(404);
    expect((await give(traveller, mainRow.userId, "reception", "br_two")).status, "no member of theirs").toBe(404);
    expect((await invite(traveller, "far", "manager", main)).status).toBe(404);
    // With row-level security on, another organization's branch does not even exist.
    expect([403, 404]).toContain((await head.send("POST", "/auth/switch-branch", { branchId: "br_two" })).status);
    expect((await end(head, "ras_two")).status).toBe(404);
    // An account in two organizations is changed by neither alone.
    const account = ((await head.ok("GET", "/users?scope=all&q=traveller")).items as Body[])[0];
    const disabled = await head.send(
      "PATCH",
      `/users/${userId}`,
      { status: "disabled" },
      { "if-match": `"${account.version}"` },
    );
    expect(disabled.status).toBe(403);

    // Leaving one organization ends nothing in the other.
    expect((await end(head, (await assignmentOf("traveller")).id)).status).toBe(200);
    const still = await traveller.ok("GET", "/session");
    expect([still.authenticated, still.branchId]).toEqual([true, "br_two"]);
    expect((await traveller.send("GET", "/organization")).status).toBe(200);
    const [row] = await database.admin<{ role: string }>("SELECT role FROM forge.users WHERE id=$1", [userId]);
    expect(row!.role, "what is left is the Head's role").toBe("owner");
  });

  it("renames the organization once, by its Head", async () => {
    const { version } = await head.ok("GET", "/organization");
    const rename = (by: Client, at: number) =>
      by.send("PATCH", "/organization", { name: "Iron House" }, { "if-match": `"${at}"` });
    expect((await rename(people.get("owner-all")!, version)).status).toBe(403);
    expect((await rename(head, version)).body.name).toBe("Iron House");
    expect((await rename(head, version)).status).toBe(412);
  });

  it("shows and changes one's own account", async () => {
    const client = people.get("owner-all")!;
    const account = await client.ok("GET", "/me/account");
    expect(account.roles).toEqual([{ role: "owner", roleName: "Owner", branchName: null }]);
    expect(account.emailVerifiedAt, "proved when joining").toBeTruthy();
    expect((await client.change("PATCH", "/me/account", account.version, { displayName: "Olive" })).displayName).toBe(
      "Olive",
    );

    const phone = await new Client(database).signIn(email("owner-all"), password);
    const { sessions } = await client.ok("GET", "/me/account");
    const [current, second] = [sessions.find((s: Body) => s.current), sessions.find((s: Body) => !s.current)];
    expect((await client.send("POST", `/me/sessions/${current.id}/revoke`)).status).toBe(409);
    expect((await people.get("desk-main")!.send("POST", `/me/sessions/${second.id}/revoke`)).status).toBe(404);
    for (const session of sessions.filter((s: Body) => !s.current))
      await client.ok("POST", `/me/sessions/${session.id}/revoke`);
    expect((await phone.send("GET", "/overview")).status).toBe(401);
  });

  it("signs out here, or everywhere", async () => {
    const devices = await Promise.all([1, 2, 3].map(() => new Client(database).signIn(email("used"), password)));
    const [a, b, c] = devices as [Client, Client, Client];
    await a.ok("POST", "/auth/logout");
    expect((await a.send("GET", "/overview")).status).toBe(401);
    expect((await b.send("GET", "/overview")).status).toBe(200);
    expect((await b.send("POST", "/auth/logout", { scope: "planet" })).status).toBe(422);
    await b.ok("POST", "/auth/logout", { scope: "everywhere" });
    expect((await c.send("GET", "/overview")).status).toBe(401);
  });

  it("verifies an address, then signs in with a code sent to it", async () => {
    const client = people.get("owner-all")!;
    const address = email("owner-all");
    const visitor = new Client(database);
    await visitor.ok("GET", "/session");
    const ask = (to: string) => visitor.send("POST", "/auth/otp", { email: to });
    // An account made in Accounts has an address that nobody has proved yet.
    await database.admin("UPDATE forge.users SET email_verified_at=NULL WHERE email=$1", [address]);
    sentCodes.clear();
    // The answer is the same for a stranger, and for an account whose address nobody has proved.
    expect((await ask("nobody@example.test")).body).toEqual({ requested: true });
    expect((await ask(address)).body).toEqual({ requested: true });
    expect(sentCodes.size).toBe(0);

    await client.ok("POST", "/me/email-verification");
    const code = sentCodes.get(`email:${address}`)!;
    expect((await client.send("POST", "/me/email-verification/confirm", { code: "000000" })).status).toBe(403);
    expect((await client.ok("POST", "/me/email-verification/confirm", { code })).emailVerifiedAt).toBeTruthy();

    await ask(address);
    const signIn = sentCodes.get(`email:${address}`)!;
    const check = (at: string, value: string) => visitor.send("POST", "/auth/otp/verify", { email: at, code: value });
    const [wrong, unknown] = [await check(address, "000000"), await check("nobody@example.test", "000000")];
    expect([wrong.status, wrong.body.detail]).toEqual([unknown.status, unknown.body.detail]);
    expect((await check(address, signIn)).body.user.displayName).toBe("Olive");
    expect((await visitor.send("GET", "/overview")).status).toBe(200);
    const again = new Client(database);
    await again.ok("GET", "/session");
    expect((await again.send("POST", "/auth/otp/verify", { email: address, code: signIn })).status, "used").toBe(401);
  });

  it("still asks for the second step after a code or a recovered password", async () => {
    const client = people.get("owner-all")!;
    const address = email("owner-all");
    const { secretBase32 } = await client.ok("POST", "/auth/mfa/setup", { currentPassword: password });
    await client.ok("POST", "/auth/mfa/verify", { code: totp(secretBase32) });

    const visitor = new Client(database);
    await visitor.ok("GET", "/session");
    await visitor.ok("POST", "/auth/otp", { email: address });
    const code = sentCodes.get(`email:${address}`)!;
    const answer = await visitor.ok("POST", "/auth/otp/verify", { email: address, code });
    expect([answer.mfaRequired, answer.user]).toEqual([true, null]);
    expect((await visitor.send("GET", "/overview")).status).toBe(401);

    await visitor.ok("POST", "/auth/recovery", { email: address });
    const recovery = sentCodes.get(`recovery:${address}`)!;
    const recover = (newPassword: string, value = recovery) =>
      visitor.send("POST", "/auth/recovery/confirm", { email: address, code: value, newPassword });
    expect((await recover("short")).status, "refused before the code is spent").toBe(422);
    expect((await recover(other, "000000")).status).toBe(401);
    expect((await recover(other)).body).toEqual({ changed: true });
    expect((await client.send("GET", "/overview")).status, "every session ended").toBe(401);
    const back = new Client(database);
    await back.ok("GET", "/session");
    expect((await back.send("POST", "/auth/login", { email: address, password })).status).toBe(401);
    expect((await back.ok("POST", "/auth/login", { email: address, password: other })).mfaRequired).toBe(true);
  });

  it("lets everybody protect their own account with an authenticator, renew its codes and turn it off", async () => {
    const desk = await join(head, "desk-two-step", "reception", main);
    const elsewhere = await new Client(database).signIn(email("desk-two-step"), password);
    const { secretBase32, otpauthUri } = await desk.ok("POST", "/auth/mfa/setup", { currentPassword: password });
    expect(otpauthUri).toContain(secretBase32);
    const codes = (await desk.ok("POST", "/auth/mfa/verify", { code: totp(secretBase32) })).recoveryCodes as string[];
    expect((await elsewhere.send("GET", "/session")).body.authenticated, "other devices").toBe(false);

    // The password alone no longer confirms anything, and a recovery code does so once.
    const renew = (body: Body) => desk.send("POST", "/auth/mfa/recovery-codes", { currentPassword: password, ...body });
    expect((await renew({})).body.type).toMatch(/mfa-step-up-required$/);
    expect((await renew({ recoveryCode: "AAAAA-BBBBB" })).status).toBe(403);
    const fresh = (await renew({ recoveryCode: codes[0] })).body.recoveryCodes as string[];
    expect(fresh).toHaveLength(8);
    expect(fresh.filter((code) => codes.includes(code))).toEqual([]);
    expect((await desk.ok("GET", "/session")).mfa.remainingRecoveryCodes).toBe(8);

    const off = (body: Body) => desk.send("POST", "/auth/mfa/disable", { currentPassword: password, ...body });
    expect((await off({ recoveryCode: codes[1] })).status, "an earlier code").toBe(403);
    expect((await off({ totpCode: totp(secretBase32) })).body.enabled).toBe(false);
    expect((await desk.ok("GET", "/session")).mfa).toMatchObject({ mfaEnabled: false, remainingRecoveryCodes: 0 });
    expect((await off({})).status, "already off").toBe(409);
    expect((await renew({})).status, "already off").toBe(409);
    await new Client(database).signIn(email("desk-two-step"), password);
    const trail = await database.admin(
      "SELECT action FROM forge.audit_events WHERE actor_user_id=(SELECT id FROM forge.users WHERE email=$1) AND action LIKE 'auth.mfa_%abled' ORDER BY action",
      [email("desk-two-step")],
    );
    expect(trail.map((row) => row.action)).toEqual(["auth.mfa_disabled", "auth.mfa_enabled"]);
  });

  it("lets nobody reset the two-step sign-in of somebody above them", async () => {
    const reset = (by: Client, userId: string) =>
      by.send("POST", `/users/${userId}/mfa-reset`, { currentPassword: password });
    const headId = (await head.ok("GET", "/session")).user.id as string;
    const owner = people.get("owner-main")!;
    expect((await reset(owner, headId)).status, "the Head").toBe(403);
    expect((await reset(owner, await idOf("owner-all"))).status, "another Owner").toBe(403);
    expect((await reset(owner, await idOf("desk-two-step"))).status).toBe(200);
    expect((await reset(head, headId)).status, "one's own").toBe(403);
  });

  it("locks an account after five wrong codes, like wrong passwords", async () => {
    await join(head, "guessed", "reception", main);
    const visitor = new Client(database);
    await visitor.ok("GET", "/session");
    const address = email("guessed");
    await visitor.ok("POST", "/auth/recovery", { email: address });
    const code = sentCodes.get(`recovery:${address}`)!;
    const recover = (value: string) =>
      visitor.send("POST", "/auth/recovery/confirm", { email: address, code: value, newPassword: other });
    for (let i = 0; i < 5; i++) expect((await recover("000000")).status).toBe(401);
    expect((await recover(code)).status, "even the right one").toBe(401);
  });

  it("changes no roles while nobody heads the organization", async () => {
    const owner = await join(head, "deputy", "owner", null);
    const row = ((await owner.ok("GET", "/role-assignments?role=reception")).items as Body[])[0]!;
    const rows = await database.admin<{ id: string }>(
      "UPDATE forge.role_assignments SET revoked_at=now() WHERE organization_id='org_main' AND role_key='org_head' AND revoked_at IS NULL RETURNING id",
    );
    try {
      expect((await owner.ok("GET", "/organization")).rolesReady).toBe(false);
      expect((await end(owner, row.id)).body.type).toMatch(/organization-head-missing$/);
    } finally {
      await database.admin("UPDATE forge.role_assignments SET revoked_at=NULL WHERE id=ANY($1)", [
        rows.map((one) => one.id),
      ]);
    }
  });

  it("offers no codes until email is set up", async () => {
    vi.stubEnv("FORGE_EMAIL_CODES", "");
    const visitor = new Client(database);
    expect((await visitor.ok("GET", "/session")).emailCodes).toBe(false);
    for (const path of ["/auth/otp", "/auth/recovery"])
      expect((await visitor.send("POST", path, { email: email("used") })).body.type).toMatch(/email-codes-off$/);
    // Nobody new can prove an address then, so an invitation takes only people who have an account.
    expect((await head.ok("GET", "/organization")).emailCodes).toBe(false);
    const fresh = await openLink((await invite(head, "no-codes", "reception", main)).body.token);
    expect((await fresh.look()).body.emailCodes).toBe(false);
    expect((await fresh.look({ sendCode: true })).body.type).toMatch(/email-codes-off$/);
    expect((await fresh.accept({ password, code: "123456" })).body.type).toMatch(/email-codes-off$/);
    const known = await openLink((await invite(head, "used", "manager", north)).body.token);
    expect((await known.accept({ password })).status).toBe(200);
    vi.stubEnv("FORGE_EMAIL_CODES", "on");
  });
});
