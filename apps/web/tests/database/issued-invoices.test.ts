// What an invoice says stays as it was issued, on a real PostgreSQL 17 (20261228110000_invoice_issued_details.sql); the
// database says which updates it has; and the links of 20261228090000_record_links.sql refuse a row without its record.
import { randomBytes } from "node:crypto";
import { readdirSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/platform/supabase-auth", () => import("./support/fake-auth"));

import { EXPECTED_SCHEMA_VERSION } from "@/server/platform/schema-version";
import type { Client } from "./support/client";
import { useAuthDatabase } from "./support/fake-auth";
import { fakeFetch } from "./support/fake-outside";
import { setUpGym } from "./support/gym";
import { createTestDatabase, hasTestServer, type TestDatabase } from "./support/test-database";

const migrations = path.resolve(import.meta.dirname, "../../../../infra/supabase/migrations");

it("knows the newest migration", () => {
  const newest = readdirSync(migrations)
    .filter((file) => file.endsWith(".sql"))
    .sort()
    .at(-1)!;
  expect(EXPECTED_SCHEMA_VERSION).toBe(newest.split("_")[0]);
});

describe.skipIf(!hasTestServer())("issued invoices and record links", { timeout: 60_000 }, () => {
  const password = `Test-${randomBytes(12).toString("base64url")}`;
  let database: TestDatabase;
  let owner: Client;
  let branchId: string;
  let memberId: string;
  let invoiceId: string;

  beforeAll(async () => {
    vi.stubEnv("FORGE_APP_SECRET", randomBytes(32).toString("base64url"));
    vi.stubGlobal("fetch", fakeFetch);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    database = await createTestDatabase();
    useAuthDatabase(database);
    ({ owner, branchId } = await setUpGym(database, password));
    await database.admin("UPDATE forge.branches SET address='1 Old Road' WHERE id=$1", [branchId]);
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
    const enrolled = await owner.ok("POST", "/enrollments", {
      memberId: null,
      member: {
        firstName: "Meera",
        lastName: "Test",
        phone: "9812345678",
        email: "meera@example.test",
        notes: null,
        legacyReference: null,
      },
      planVersionId: plan.versions[0].id,
      startDate: new Date().toISOString().slice(0, 10),
      trainerId: null,
    });
    invoiceId = enrolled.invoice.id;
    memberId = (await owner.ok("GET", "/members")).items[0].id;
  }, 60_000);
  afterAll(async () => {
    await database?.drop();
  });

  it("keeps the names and address it was issued with, until the member is anonymized", async () => {
    const asIssued = { memberName: "Meera Test", branchName: "Main", branchAddress: "1 Old Road" };
    const invoice = () => owner.ok("GET", `/invoices/${invoiceId}`);
    expect((await invoice()).issuedAs).toEqual(asIssued);

    await database.admin("UPDATE forge.members SET last_name='Married' WHERE id=$1", [memberId]);
    await database.admin("UPDATE forge.branches SET name='Renamed',address='2 New Road' WHERE id=$1", [branchId]);
    const reprint = await invoice();
    expect(reprint.issuedAs).toEqual(asIssued);
    // The link to the member shows who they are today.
    expect(reprint.memberName).toBe("Meera Married");

    // Issued by an older version of the app: nothing was kept, so today's names are shown.
    await database.admin(
      `INSERT INTO forge.invoices (id,branch_id,member_id,number,status,issue_date,due_date,total_minor,currency,version,created_by,created_at)
       VALUES ('inv_old',$1,$2,'INV-OLD','open',current_date,current_date,5000,'INR',1,'test',now())`,
      [branchId, memberId],
    );
    expect((await owner.ok("GET", "/invoices/inv_old")).issuedAs).toEqual({
      memberName: "Meera Married",
      branchName: "Renamed",
      branchAddress: "2 New Road",
    });

    await owner.ok("POST", `/members/${memberId}/anonymize`, { reason: "Asked", currentPassword: password });
    expect((await invoice()).issuedAs).toEqual({ ...asIssued, memberName: "Anonymized Member" });
  });

  it("says in GET /health whether the database is behind", async () => {
    expect(await owner.ok("GET", "/health")).toMatchObject({ database: "connected", schema: "current" });
    await database.admin("COMMENT ON SCHEMA forge IS 'schema version 20261207000100'");
    expect(await owner.ok("GET", "/health")).toMatchObject({ database: "connected", schema: "behind" });
    await database.admin("COMMENT ON SCHEMA forge IS NULL");
    expect(await owner.ok("GET", "/health")).toMatchObject({ schema: "behind" });
  });

  it("refuses a record whose member is missing or in another branch, and keeps a member who has records", async () => {
    await database.admin(
      `INSERT INTO forge.branches (id,name,address,time_zone,currency,default_country_code,financial_year_start_month,is_default,version,created_at)
       VALUES ('b_other','Other','','Asia/Kolkata','INR','+91',4,false,1,now())`,
    );
    const pay = (branch: string, member: string) =>
      database.admin(
        `INSERT INTO forge.payments (id,branch_id,member_id,amount_minor,currency,method,received_at,recorded_by,created_at)
         VALUES ('pay_'||$1,$1,$2,100,'INR','cash',now(),'test',now())`,
        [branch, member],
      );
    await expect(pay(branchId, "mem_missing")).rejects.toMatchObject({ code: "23503" });
    await expect(pay("b_other", memberId)).rejects.toMatchObject({ code: "23503" });
    await expect(database.admin("DELETE FROM forge.members WHERE id=$1", [memberId])).rejects.toMatchObject({
      code: "23503",
    });
    await expect(pay(branchId, memberId)).resolves.toBeDefined();
  });
});
