// The end date, trainer and balance in the member list: which membership the date comes from, what counts as owed, and
// that a trainer never gets a balance.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/platform/supabase-auth", () => import("./support/fake-auth"));

import { Client } from "./support/client";
import { useAuthDatabase } from "./support/fake-auth";
import { fakeFetch } from "./support/fake-outside";
import { setUpGym } from "./support/gym";
import { createTestDatabase, hasTestServer, type TestDatabase } from "./support/test-database";

const password = `Test-${randomBytes(12).toString("base64url")}`;

describe.skipIf(!hasTestServer())("the facts beside a member in the list", { timeout: 60_000 }, () => {
  let database: TestDatabase;
  let owner: Client;
  let branchId: string;

  beforeAll(async () => {
    vi.stubEnv("FORGE_APP_SECRET", randomBytes(32).toString("base64url"));
    vi.stubGlobal("fetch", fakeFetch);
    database = await createTestDatabase();
    useAuthDatabase(database);
    ({ owner, branchId } = await setUpGym(database, password));
    // Only the list reads these rows, so the plan versions and users they would point at are left out.
    for (const table of ["memberships", "invoices", "payment_allocations"]) {
      await database.admin(`ALTER TABLE forge.${table} DISABLE TRIGGER ALL`);
    }
  }, 60_000);

  afterAll(async () => {
    await database?.drop();
  });

  const join = async (firstName: string, phone: string): Promise<string> =>
    (await owner.ok("POST", "/members", { firstName, lastName: "Test", phone, email: `${firstName}@example.test` })).id;
  const membership = (id: string, memberId: string, status: string, start: string, end: string) =>
    database.admin(
      `INSERT INTO forge.memberships
         (id,branch_id,member_id,plan_version_id,start_date,end_date,status,price_minor,currency,created_by,created_at)
       VALUES ($1,$2,$3,'none',$4,$5,$6,1,'INR','test',now())`,
      [id, branchId, memberId, start, end, status],
    );
  const listed = async (client: Client) => {
    const page = await client.ok("GET", "/members?limit=25");
    return Object.fromEntries(
      (page.items as Record<string, unknown>[]).map(
        ({ displayName, membershipEndsOn, trainerName, outstandingMinor }) => [
          String(displayName).split(" ")[0],
          [membershipEndsOn, trainerName, outstandingMinor],
        ],
      ),
    );
  };

  it("shows the running plan's end, the trainer and what is owed, and no balance to a trainer", async () => {
    const [ravi, meera] = [await join("Ravi", "9812345678"), await join("Meera", "9812345679")];
    await join("New", "9812345670");
    await membership("ms_old", ravi, "expired", "2001-01-01", "2001-12-31");
    await membership("ms_now", ravi, "active", "2002-01-01", "2999-06-30");
    await membership("ms_next", ravi, "scheduled", "2999-07-01", "2999-12-31");
    await membership("ms_past", meera, "expired", "2001-01-01", "2001-12-31");
    await membership("ms_gone", meera, "cancelled", "2003-01-01", "2003-12-31");

    const trainer = await owner.ok("POST", "/trainers", { name: "Asha", specialty: "", phone: null, email: null });
    for (const [id, memberId, until] of [
      ["ta_ravi", ravi, null],
      ["ta_meera", meera, "2002-01-01"],
    ]) {
      await database.admin(
        `INSERT INTO forge.trainer_assignments (id,branch_id,member_id,trainer_id,assigned_from,assigned_to,assigned_by,created_at)
         VALUES ($1,$2,$3,$4,'2001-01-01',$5,'test',now())`,
        [id, branchId, memberId, trainer.id, until],
      );
    }

    const invoice = (id: string, memberId: string, status: string, totalMinor: number) =>
      database.admin(
        `INSERT INTO forge.invoices
           (id,branch_id,member_id,number,issue_date,due_date,status,total_minor,currency,version,created_by,created_at)
         VALUES ($1::text,$2,$3,$1::text,current_date,current_date,$4,$5,'INR',1,'test',now())`,
        [id, branchId, memberId, status, totalMinor],
      );
    await invoice("inv_a01", ravi, "partially_paid", 50_000);
    await invoice("inv_a02", ravi, "void", 90_000);
    await database.admin(
      `INSERT INTO forge.payment_allocations (id,branch_id,payment_id,invoice_id,amount_minor,created_by,created_at)
       VALUES ('al_1',$1,'pay_1','inv_a01',20000,'test',now()),('al_2',$1,'pay_1','inv_a01',-5000,'test',now())`,
      [branchId],
    );

    expect(await listed(owner)).toEqual({
      Ravi: ["2999-06-30", "Asha", 35_000],
      Meera: ["2001-12-31", null, 0],
      New: [null, null, 0],
    });

    const made = await owner.ok("POST", "/users", {
      email: "asha@example.test",
      displayName: "Asha",
      role: "trainer",
      memberId: null,
      trainerId: trainer.id,
      currentPassword: password,
    });
    const asha = new Client(database);
    await asha.ok("GET", "/session");
    await asha.ok("POST", "/auth/login", { email: "asha@example.test", password: made.temporaryPassword });
    await asha.ok("POST", "/auth/change-password", {
      currentPassword: made.temporaryPassword,
      newPassword: `${password}-asha`,
    });
    expect(await listed(asha)).toEqual({ Ravi: ["2999-06-30", "Asha", null] });
  });
});
