// Two rules that live in the database's own values: how long a temporary password works, and the record of who opened a
// member's health data.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/platform/supabase-auth", () => import("./support/fake-auth"));

import { Client, type Body } from "./support/client";
import { useAuthDatabase } from "./support/fake-auth";
import { fakeFetch } from "./support/fake-outside";
import { setUpGym } from "./support/gym";
import { createTestDatabase, hasTestServer, type TestDatabase } from "./support/test-database";

const password = `Test-${randomBytes(12).toString("base64url")}`;
const hour = 3_600_000;

describe.skipIf(!hasTestServer())("temporary passwords and views of health data", { timeout: 60_000 }, () => {
  let database: TestDatabase;
  let owner: Client;
  let trainerId: string;
  let memberId: string;

  beforeAll(async () => {
    vi.stubEnv("FORGE_APP_SECRET", randomBytes(32).toString("base64url"));
    vi.stubGlobal("fetch", fakeFetch);
    database = await createTestDatabase();
    useAuthDatabase(database);
    ({ owner } = await setUpGym(database, password));
    trainerId = (await owner.ok("POST", "/trainers", { name: "Asha", specialty: "", phone: null, email: null })).id;
    const member = await owner.ok("POST", "/members", {
      firstName: "Meera",
      lastName: "Test",
      phone: "9812345678",
      email: "meera@example.test",
    });
    memberId = member.id;
  }, 60_000);

  afterAll(async () => {
    await database?.drop();
  });

  const create = (name: string, role: string, link: Body = {}) =>
    owner.ok("POST", "/users", {
      email: `${name}@example.test`,
      displayName: name,
      role,
      memberId: null,
      trainerId: null,
      ...link,
      currentPassword: password,
    });
  const listed = async (id: string) => ((await owner.ok("GET", "/users")).items as Body[]).find((u) => u.id === id);
  const signIn = async (name: string, secret: string) => {
    const client = new Client(database);
    await client.ok("GET", "/session");
    return {
      client,
      answer: await client.send("POST", "/auth/login", { email: `${name}@example.test`, password: secret }),
    };
  };
  const expire = (id: string) =>
    database.admin("UPDATE forge.users SET temporary_password_expires_at=now()-interval '1 second' WHERE id=$1", [id]);
  const hoursLeft = (value: string) => (+new Date(value) - Date.now()) / hour;

  it("gives a new account 72 hours, then refuses the temporary password until it is reset", async () => {
    const made = await create("ravi", "reception");
    expect(hoursLeft(made.temporaryPasswordExpiresAt)).toBeCloseTo(72, 1);
    expect((await listed(made.user.id)).temporaryPasswordExpiresAt).toBe(made.temporaryPasswordExpiresAt);
    const early = await signIn("ravi", made.temporaryPassword);
    expect(early.answer.status).toBe(200);

    await expire(made.user.id);
    const late = await signIn("ravi", made.temporaryPassword);
    expect(late.answer.status).toBe(403);
    expect(late.answer.body.type).toMatch(/temporary-password-expired$/);
    expect(late.answer.body.detail).toBe("This temporary password has expired. Ask your gym to reset your password.");
    // A wrong password learns nothing about the account.
    const wrong = await signIn("ravi", "not the password");
    expect([wrong.answer.status, wrong.answer.body.type]).toEqual([401, expect.stringMatching(/invalid-credentials$/)]);
    // Nor does a session opened in time help afterwards.
    const change = { currentPassword: made.temporaryPassword, newPassword: `${password}-ravi` };
    const refused = await early.client.send("POST", "/auth/change-password", change);
    expect([refused.status, refused.body.type]).toEqual([403, expect.stringMatching(/temporary-password-expired$/)]);

    const reset = await owner.ok("POST", `/users/${made.user.id}/reset-password`, { currentPassword: password });
    expect(hoursLeft(reset.temporaryPasswordExpiresAt)).toBeCloseTo(72, 1);
    const again = await signIn("ravi", reset.temporaryPassword);
    expect(again.answer.status).toBe(200);
    await again.client.ok("POST", "/auth/change-password", { ...change, currentPassword: reset.temporaryPassword });

    // Their own password has no deadline, whatever the column still holds.
    await expire(made.user.id);
    expect((await listed(made.user.id)).temporaryPasswordExpiresAt).toBeNull();
    expect((await signIn("ravi", change.newPassword)).answer.status).toBe(200);
  });

  it("records who opened a member's health data, without what it says", async () => {
    const open = async (name: string, role: string, link: Body) => {
      const made = await create(name, role, link);
      const { client } = await signIn(name, made.temporaryPassword);
      await client.ok("POST", "/auth/change-password", {
        currentPassword: made.temporaryPassword,
        newPassword: `${password}-${name}`,
      });
      return client;
    };
    await database.admin(
      `INSERT INTO forge.trainer_assignments (id,branch_id,member_id,trainer_id,assigned_from,assigned_by,created_at)
       SELECT 'ta_test',branch_id,id,$2,current_date,'test',now() FROM forge.members WHERE id=$1
         AND NOT EXISTS (SELECT 1 FROM forge.trainer_assignments WHERE member_id=$1 AND assigned_to IS NULL)`,
      [memberId, trainerId],
    );
    const trainer = await open("asha", "trainer", { trainerId });
    const self = await open("meera", "member", { memberId });
    const views = async () => (await owner.ok("GET", "/audit?entity=health_record")).items as Body[];

    await self.ok("POST", `/members/${memberId}/consents`, { purpose: "assessments", evidenceNote: "Agreed" });
    await trainer.ok("GET", `/members/${memberId}/assessments`);
    expect(await views(), "there was nothing to see yet").toEqual([]);

    await trainer.ok("POST", `/members/${memberId}/assessments`, {
      measuresJson: '{"weightKg":70}',
      notes: "Knee pain",
      assessedOn: null,
    });
    await self.ok("GET", `/members/${memberId}/assessments`);
    expect(await views(), "a member reading their own").toEqual([]);

    await trainer.ok("GET", `/members/${memberId}/assessments`);
    const [view, ...others] = await views();
    expect(others).toEqual([]);
    expect(view).toMatchObject({
      action: "assessment.viewed",
      actorName: "asha",
      actorRole: "trainer",
      entityId: memberId,
      metadataJson: "{}",
    });

    // No record, no data.
    await database.admin("REVOKE INSERT ON forge.audit_events FROM forge_runtime");
    const blocked = await trainer.send("GET", `/members/${memberId}/assessments`);
    await database.admin("GRANT INSERT ON forge.audit_events TO forge_runtime");
    expect(blocked.status).toBe(500);
    const allowed = await trainer.send("GET", `/members/${memberId}/assessments`);
    // Not the weight itself: the ids in the error can contain any two digits.
    for (const detail of ["weightKg", "Knee pain"]) {
      expect(allowed.text).toContain(detail);
      expect(blocked.text).not.toContain(detail);
    }
  });
});
