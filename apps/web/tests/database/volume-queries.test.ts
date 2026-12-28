// Statements rewritten so they stay fast with thousands of members (docs/architecture/scale-hardening.md). Each answer is
// compared with the plain way of asking the same question, on records that hit every edge of the rule.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/platform/supabase-auth", () => import("./support/fake-auth"));

import type { Client } from "./support/client";
import { useAuthDatabase } from "./support/fake-auth";
import { fakeFetch } from "./support/fake-outside";
import { setUpGym } from "./support/gym";
import { createTestDatabase, hasTestServer, type TestDatabase } from "./support/test-database";

/** Offsets of the last day from the gym's today, one member each: around the 14-day window and far outside it. */
const lastDays = [-40, -15, -14, -13, -1, 0, 1, 13, 14, 15, 40];
const today = "(now() AT TIME ZONE 'Asia/Kolkata')::date";
const seeds = [
  `INSERT INTO forge.plans (id,branch_id,name,description,active,version,created_at) VALUES ('plan_1',$1,'Monthly','',true,1,now())`,
  `INSERT INTO forge.plan_versions (id,plan_id,version_no,duration_days,price_minor,currency,freeze_allowed,max_freeze_days,effective_from,created_at)
   SELECT 'pv_1','plan_1',1,30,100000,'INR',true,20,current_date-100,now() WHERE $1::text IS NOT NULL`,
  `INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,phone,email,status,version,created_at,allow_duplicate_phone)
   SELECT 'm_'||n,$1,'M-'||n,'Test','Member '||n,'+9198000000'||lpad(n::text,2,'0'),'m'||n||'@example.com','active',1,now(),false
   FROM generate_series(1,${lastDays.length}) n`,
  `INSERT INTO forge.memberships (id,branch_id,member_id,plan_version_id,start_date,end_date,status,price_minor,currency,created_by,created_at,auto_renew)
   SELECT 's_'||n,$1,'m_'||n,'pv_1',${today}+last-29,${today}+last,CASE WHEN last<0 THEN 'expired' ELSE 'active' END,100000,'INR','test',now(),false
   FROM unnest(ARRAY[${lastDays.join(",")}]) WITH ORDINALITY d(last,n)`,
  // Member 5 also has a later plan inside the window, member 4 one outside it, and member 7 a cancelled one.
  `INSERT INTO forge.memberships (id,branch_id,member_id,plan_version_id,start_date,end_date,status,price_minor,currency,created_by,created_at,auto_renew)
   SELECT 'later_'||n,$1,'m_'||n,'pv_1',${today}+last-5,${today}+last,status,100000,'INR','test',now(),false
   FROM (VALUES (5,10,'active'),(4,60,'active'),(7,70,'cancelled')) v(n,last,status)`,
  // Every invoice state, all past due: unpaid, partly paid, paid and void.
  `INSERT INTO forge.invoices (id,branch_id,member_id,number,status,issue_date,due_date,total_minor,currency,version,created_by,created_at)
   SELECT 'i_'||n,$1,'m_'||n,'INV-'||n,status,${today}-30,${today}-20,5000,'INR',1,'test',now()
   FROM (VALUES (1,'open'),(2,'partially_paid'),(3,'paid'),(4,'void')) v(n,status)`,
  `INSERT INTO forge.payments (id,branch_id,member_id,amount_minor,currency,method,received_at,recorded_by,created_at)
   SELECT 'p_'||n,$1,'m_'||n,amount,'INR','cash',now(),'test',now() FROM (VALUES (2,2000),(3,5000)) v(n,amount)`,
  `INSERT INTO forge.payment_allocations (id,branch_id,payment_id,invoice_id,amount_minor,created_by,created_at)
   SELECT 'a_'||n,$1,'p_'||n,'i_'||n,amount,'test',now() FROM (VALUES (2,2000),(3,5000)) v(n,amount)`,
  `INSERT INTO forge.attendance (id,branch_id,member_id,checked_in_at,gym_day,source,recorded_by,created_at)
   SELECT 'v_'||n,$1,'m_1',now()-n*interval '1 hour',${today}-(n%2),'desk','test',now() FROM generate_series(1,2100) n`,
];

describe.skipIf(!hasTestServer())("statements for large branches", { timeout: 60_000 }, () => {
  let database: TestDatabase;
  let owner: Client;
  let branchId = "";

  beforeAll(async () => {
    vi.stubEnv("FORGE_APP_SECRET", randomBytes(32).toString("base64url"));
    vi.stubGlobal("fetch", fakeFetch);
    database = await createTestDatabase();
    useAuthDatabase(database);
    ({ owner, branchId } = await setUpGym(database, "correct horse battery staple"));
    for (const sql of seeds) await database.admin(sql, [branchId]);
  }, 180_000);
  afterAll(async () => {
    await database?.drop();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  const gymDay = (offset: number) =>
    new Date(Date.now() + 330 * 60_000 + offset * 86_400_000).toISOString().slice(0, 10);

  it("counts the renewals due by each member's last plan", async () => {
    const [plain] = await database.admin(
      `SELECT count(*)::int AS due FROM (
         SELECT DISTINCT ON (member_id) id,end_date FROM forge.memberships
         WHERE branch_id=$1 AND status IN ('active','expired') AND cancel_effective_date IS NULL
         ORDER BY member_id,end_date DESC,id) r
       WHERE abs(r.end_date-${today})<=14`,
      [branchId],
    );
    expect(plain?.due).toBe(6);
    expect((await owner.ok("GET", "/overview")).renewalsDueCount).toBe(plain?.due);
  });

  it("lists only unpaid and partly paid invoices as money still due", async () => {
    const report = await owner.ok("GET", "/reports/outstanding_balances");
    const rows = report.rows as { number: string; outstandingMinor: number }[];
    expect(rows.map((row) => [row.number, row.outstandingMinor])).toEqual([
      ["INV-1", 5000],
      ["INV-2", 3000],
    ]);
  });

  it("says how many rows a long report has, also past the 2,000 it shows", async () => {
    const report = await owner.ok("GET", `/reports/attendance?from=${gymDay(-1)}&to=${gymDay(0)}`);
    expect(report.rows).toHaveLength(2000);
    const [entry] = await database.admin(
      "SELECT metadata AS details FROM forge.audit_events WHERE action='report.exported' AND entity_id='attendance'",
    );
    expect(entry?.details).toMatchObject({ rowCount: 2100 });
  });
});
