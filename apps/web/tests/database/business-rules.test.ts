// Several pages show who is due for renewal and what is still to be paid. Each rule is written once
// (server/services/renewal-rules.ts, balance-rules.ts); here every page that shows it has to give the same answer.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/platform/supabase-auth", () => import("./support/fake-auth"));

import type { Client } from "./support/client";
import { useAuthDatabase } from "./support/fake-auth";
import { fakeFetch } from "./support/fake-outside";
import { setUpGym } from "./support/gym";
import { createTestDatabase, hasTestServer, type TestDatabase } from "./support/test-database";

/** One member each: the member's status, then the plans as [status, last day from today, the plan it renews]. */
const people: Record<string, [string, ...[string, number, string?][]]> = {
  today: ["active", ["active", 0]],
  soon: ["active", ["active", 14]],
  lapsed: ["active", ["expired", -14]],
  later: ["active", ["active", 15]],
  "long-gone": ["active", ["expired", -15]],
  renewed: ["active", ["active", 3], ["scheduled", 33, "renewed_0"]],
  "bought-another": ["active", ["active", 4], ["active", 60]],
  "two-plans": ["active", ["expired", -9], ["active", 9]],
  cancelled: ["active", ["cancelled", 5]],
  "ends-early": ["active", ["active", 6]],
  left: ["inactive", ["active", 7]],
  erased: ["anonymized", ["active", 8]],
};
const due = ["lapsed", "soon", "today", "two-plans"];
const endingSoon = ["soon_0", "today_0", "two-plans_1"];

describe.skipIf(!hasTestServer())("pages that show the same thing", { timeout: 60_000 }, () => {
  let database: TestDatabase;
  let owner: Client;
  let branchId = "";

  beforeAll(async () => {
    vi.stubEnv("FORGE_APP_SECRET", randomBytes(32).toString("base64url"));
    vi.stubGlobal("fetch", fakeFetch);
    database = await createTestDatabase();
    useAuthDatabase(database);
    ({ owner, branchId } = await setUpGym(database, "correct horse battery staple"));
    const today = "(now() AT TIME ZONE (SELECT time_zone FROM forge.branches WHERE id=$1))::date";
    // The plans of one member overlap here, which the rules must not depend on.
    await database.admin("ALTER TABLE forge.memberships DROP CONSTRAINT excl_memberships_no_overlap");
    await database.admin("ALTER TABLE forge.memberships DISABLE TRIGGER ALL");
    await database.admin(
      `INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,status,version,created_at,allow_duplicate_phone)
       SELECT x->>0,$1,'T-'||n,'Test',x->>0,x->>1,1,now(),false
       FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS t(x,n)`,
      [branchId, JSON.stringify(Object.entries(people).map(([name, [status]]) => [name, status]))],
    );
    await database.admin(
      `INSERT INTO forge.plans (id,branch_id,name,description,active,version,created_at)
       VALUES ('plan_1',$1,'Monthly','',true,1,now())`,
      [branchId],
    );
    await database.admin(
      `INSERT INTO forge.plan_versions (id,plan_id,version_no,duration_days,price_minor,currency,freeze_allowed,
         max_freeze_days,effective_from,created_at)
       VALUES ('pv_1','plan_1',1,30,1,'INR',false,0,current_date-100,now())`,
    );
    const plans = Object.entries(people).flatMap(([name, [, ...own]]) =>
      own.map(([status, last, renews], i) => [`${name}_${i}`, name, status, last, renews ?? null]),
    );
    await database.admin(
      `INSERT INTO forge.memberships (id,branch_id,member_id,plan_version_id,start_date,end_date,status,price_minor,currency,
         created_by,created_at,previous_membership_id,cancel_effective_date)
       SELECT x->>0,$1,x->>1,'pv_1',${today}+(x->>3)::int-29,${today}+(x->>3)::int,x->>2,1,'INR','test',now(),x->>4,
         CASE WHEN x->>1 IN ('cancelled','ends-early') THEN ${today}+2 END
       FROM jsonb_array_elements($2::jsonb) x`,
      [branchId, JSON.stringify(plans)],
    );
    // Every state of an invoice; the last two are not overdue yet, or belong to somebody whose details were erased.
    await database.admin(
      `INSERT INTO forge.invoices (id,branch_id,member_id,number,status,issue_date,due_date,total_minor,currency,version,created_by,created_at)
       SELECT 'i_'||n,$1,member,'INV-'||n,status,${today}-30,${today}+due,5000,'INR',1,'test',now()
       FROM (VALUES (1,'soon','open',-20),(2,'soon','partially_paid',-20),(3,'soon','paid',-20),(4,'soon','void',-20),
         (5,'today','open',0),(6,'left','open',-1)) v(n,member,status,due)`,
      [branchId],
    );
    await database.admin(
      `INSERT INTO forge.payments (id,branch_id,member_id,amount_minor,currency,method,received_at,recorded_by,created_at)
       SELECT 'p_'||n,$1,'soon',amount,'INR','upi_manual',now(),'test',now() FROM (VALUES (2,2500),(3,5000)) v(n,amount)`,
      [branchId],
    );
    await database.admin(
      `INSERT INTO forge.payment_allocations (id,branch_id,payment_id,invoice_id,amount_minor,created_by,created_at)
       SELECT 'a_'||n,$1,'p_'||n,'i_'||n,amount,'test',now() FROM (VALUES (2,2000),(3,5000)) v(n,amount)`,
      [branchId],
    );
  }, 180_000);

  afterAll(async () => {
    await database?.drop();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  const names = (rows: Record<string, string>[], key: string) => rows.map((row) => row[key]).sort();

  it("name the same members as due for renewal", async () => {
    expect(names((await owner.ok("GET", "/renewals")).items, "memberId")).toEqual(due);
    expect(names((await owner.ok("GET", "/reports/renewals")).rows, "memberId")).toEqual(due);
    expect(names((await owner.ok("GET", "/members?renewalDue=true")).items, "id")).toEqual(due);
    expect((await owner.ok("GET", "/overview")).renewalsDueCount).toBe(due.length);
  });

  it("follow the branch's own renewal window", async () => {
    const window = (days: number) =>
      database.admin(
        `INSERT INTO forge.settings (branch_id,key,value,version,updated_by,updated_at)
         VALUES ($1,'policies',jsonb_build_object('renewalWindowDays',$2::int),1,'test',now())
         ON CONFLICT (branch_id,key) DO UPDATE SET value=forge.settings.value||excluded.value`,
        [branchId, days],
      );
    await window(9);
    try {
      expect(names((await owner.ok("GET", "/renewals")).items, "memberId")).toEqual(["today", "two-plans"]);
      expect(names((await owner.ok("GET", "/reports/renewals")).rows, "memberId")).toEqual(["today", "two-plans"]);
      expect((await owner.ok("GET", "/overview")).renewalsDueCount).toBe(2);
      // A window in the address still wins.
      expect(names((await owner.ok("GET", "/renewals?window=14")).items, "memberId")).toEqual(due);
    } finally {
      await window(14);
    }
  });

  it("count the same plans as ending soon", async () => {
    expect((await owner.ok("GET", "/alerts")).expiringPlans.count).toBe(endingSoon.length);
    const { items } = await owner.ok("GET", "/branches/overview");
    expect(items[0].expiringSoon).toBe(endingSoon.length);
  });

  it("show the same money still to be paid", async () => {
    const report = await owner.ok("GET", "/reports/outstanding_balances");
    expect(names(report.rows, "number")).toEqual(["INV-1", "INV-2", "INV-5", "INV-6"]);
    expect(report.totalOutstandingMinor).toBe(18_000);
    expect(await owner.ok("GET", "/overview")).toMatchObject({ outstandingMinor: 18_000, openInvoicesCount: 4 });
    const one = async (id: string) => (await owner.ok("GET", `/members/${id}`)) as Record<string, number>;
    expect(await one("soon")).toMatchObject({ outstandingMinor: 8_000, unallocatedMinor: 500 });
    expect(await one("today")).toMatchObject({ outstandingMinor: 5_000, unallocatedMinor: 0 });
    // Due today is still in time.
    expect((await owner.ok("GET", "/alerts")).overdueDues.count).toBe(3);
  });
});
