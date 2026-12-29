// Record ids that arrive in a body or a filter instead of the path (OWASP API1). The operations come from `references` in
// packages/api-contract/branch-isolation.json, which .NET runs too (BranchIsolationTests): another branch's id must be
// answered exactly like a missing one, and the branch's own id must not be.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/platform/supabase-auth", () => import("./support/fake-auth"));

import plan from "../../../../packages/api-contract/branch-isolation.json";
import type { Answer, Client } from "./support/client";
import { useAuthDatabase } from "./support/fake-auth";
import { fakeFetch } from "./support/fake-outside";
import { setUpGym } from "./support/gym";
import { createTestDatabase, hasTestServer, type TestDatabase } from "./support/test-database";

interface Reference {
  op: string;
  ids?: string[];
  ifMatch?: boolean;
  stepUp?: boolean;
  sameWhenOwn?: string;
  body?: Record<string, unknown>;
}

const PASSWORD = "correct horse battery staple";
/** $1 is the branch and the ending of every id in it. */
const seeds = [
  `INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,phone,email,status,version,created_at,allow_duplicate_phone)
   VALUES ('member_'||$1,$1,'M-1','Asha','Rao','+919800000001','asha@example.com','active',1,now(),false)`,
  `INSERT INTO forge.plans (id,branch_id,name,description,active,version,created_at)
   SELECT p||$1,$1,p,'',true,1,now() FROM unnest(ARRAY['planVersion_','dearerPlanVersion_']) p`,
  `INSERT INTO forge.plan_versions (id,plan_id,version_no,duration_days,price_minor,currency,freeze_allowed,max_freeze_days,effective_from,created_at)
   SELECT p||$1,p||$1,1,30,price,'INR',true,20,current_date-100,now()
   FROM (VALUES ('planVersion_',100000),('dearerPlanVersion_',400000)) v(p,price)`,
  `INSERT INTO forge.memberships (id,branch_id,member_id,plan_version_id,start_date,end_date,status,price_minor,currency,created_by,created_at,auto_renew)
   VALUES ('membership_'||$1,$1,'member_'||$1,'planVersion_'||$1,current_date-10,current_date+20,'active',100000,'INR','test',now(),false)`,
  `INSERT INTO forge.invoices (id,branch_id,member_id,number,status,issue_date,due_date,total_minor,currency,version,created_by,created_at)
   VALUES ('invoice_'||$1,$1,'member_'||$1,'INV-1','open',current_date,current_date,5000,'INR',1,'test',now())`,
  `INSERT INTO forge.users (id,email,display_name,role,status,must_change_password,failed_login_count,security_stamp,mfa_enabled,version,created_at)
   VALUES ('user_'||$1,$1||'@staff.test','Staff','reception','active',false,0,'',false,1,now())`,
  `INSERT INTO forge.user_branches (user_id,branch_id) VALUES ('user_'||$1,$1)`,
  `INSERT INTO forge.organization_memberships (organization_id,user_id) VALUES ('org_main','user_'||$1)`,
  `INSERT INTO forge.trainers (id,branch_id,name,specialty,status,version,created_at)
   VALUES ('trainer_'||$1,$1,'Tara','Yoga','active',1,now())`,
  `INSERT INTO forge.trainer_assignments (id,branch_id,member_id,trainer_id,assigned_from,assigned_by,created_at)
   VALUES ('assigned_'||$1,$1,'member_'||$1,'trainer_'||$1,'2020-01-01','test',now())`,
  `INSERT INTO forge.classes (id,branch_id,name,trainer_id,starts_at,ends_at,capacity,status,version,created_by,created_at)
   VALUES ('class_'||$1,$1,'Yoga','trainer_'||$1,now()-interval '2 hours',now()-interval '1 hour',10,'scheduled',1,'test',now())`,
  `INSERT INTO forge.bookings (id,branch_id,class_id,member_id,status,late_cancel,created_by,created_at)
   VALUES ('booking_'||$1,$1,'class_'||$1,'member_'||$1,'booked',false,'test',now())`,
  `INSERT INTO forge.leads (id,branch_id,first_name,last_name,phone,email,source,stage,owner_user_id,version,created_at)
   VALUES ('lead_'||$1,$1,'Riya','Shah','+919800000001','riya@example.com','walk_in','new','user_'||$1,1,now())`,
  `INSERT INTO forge.payments (id,branch_id,member_id,amount_minor,currency,method,received_at,recorded_by,created_at)
   VALUES ('payment_'||$1,$1,'member_'||$1,5000,'INR','cash',now(),'test',now())`,
  `INSERT INTO forge.assets (id,branch_id,asset_tag,name,location,status,version,created_at)
   VALUES ('asset_'||$1,$1,'BIKE-1','Bike','Hall','in_service',1,now())`,
  `INSERT INTO forge.maintenance_tasks (id,branch_id,asset_id,description,due_on,status,version,created_by,created_at)
   VALUES ('maintenance_'||$1,$1,'asset_'||$1,'Oil','2030-01-01','open',1,'test',now())`,
  `INSERT INTO forge.complaints (id,branch_id,category,priority,subject,details,created_by,created_at,updated_at)
   VALUES ('complaint_'||$1,$1,'other','low','Noise','Loud','test',now(),now())`,
  `INSERT INTO forge.inventory_items (id,branch_id,name,category,unit,reorder_threshold,supplier,unit_cost_minor,sale_price_minor,currency,version,created_at)
   VALUES ('item_'||$1,$1,'Water','drinks','bottle',0,'Acme',100,200,'INR',1,now())`,
  `INSERT INTO forge.attendance (id,branch_id,member_id,checked_in_at,gym_day,source,recorded_by,created_at)
   VALUES ('visit_'||$1,$1,'member_'||$1,now()-interval '3 days',current_date-3,'desk','test',now())`,
  `INSERT INTO forge.biometric_devices (id,branch_id,serial_number,device_name,last_synced_at,created_at)
   VALUES ('device_'||$1,$1,'device_'||$1,'Door',now(),now())`,
  `INSERT INTO forge.biometric_member_mappings (id,branch_id,member_id,device_serial,external_user_id,created_at,updated_at)
   VALUES ('mapping_'||$1,$1,'member_'||$1,'device_'||$1,'41',now(),now())`,
  `INSERT INTO forge.biometric_punch_events (id,branch_id,device_serial,external_user_id,punch_time_raw,punch_at,ingest_status,created_at)
   VALUES ('punch_'||$1,$1,'device_'||$1,'99','raw',now(),'unmapped',now())`,
];

describe.skipIf(!hasTestServer())("ids in bodies and filters", { timeout: 60_000 }, () => {
  let database: TestDatabase;
  let owner: Client;
  /** The caller's branch. Every case gets its own, so no request sees what an earlier one did. */
  let home = "";
  let homes = 0;
  const other = "br_other";

  async function addBranch(branchId: string) {
    await database.admin(
      `INSERT INTO forge.branches (id,name,time_zone,currency,default_country_code,financial_year_start_month,is_default,version,created_at)
       VALUES ($1::varchar,upper($1::varchar),'Asia/Kolkata','INR','91',4,false,1,now())`,
      [branchId],
    );
    for (const sql of seeds) await database.admin(sql, [branchId]);
  }

  beforeAll(async () => {
    vi.stubEnv("FORGE_APP_SECRET", randomBytes(32).toString("base64url"));
    vi.stubGlobal("fetch", fakeFetch);
    database = await createTestDatabase();
    useAuthDatabase(database);
    ({ owner } = await setUpGym(database, PASSWORD));
    await addBranch(other);
  }, 180_000);
  beforeEach(async () => {
    home = `br_home${++homes}`;
    await addBranch(home);
    await database.admin(
      "INSERT INTO forge.user_branches (user_id,branch_id) SELECT id,$1 FROM forge.users WHERE role='owner'",
      [home],
    );
    await database.admin("UPDATE forge.sessions SET active_branch_id=$1", [home]);
  });
  afterAll(async () => {
    await database?.drop();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  async function send(reference: Reference, branchOfId: string): Promise<Answer> {
    const fill = (text: string) =>
      text
        .replace(/\[\[(\w+)\]\]/g, (_, name: string) => `${name}_${branchOfId}`)
        .replace(/\{\{(\w+)\}\}/g, (_, name: string) => `${name}_${home}`);
    const [method, path] = reference.op.split(" ") as [string, string];
    const ids = [...(reference.ids ?? [])];
    return owner.send(
      method,
      fill(path.replace(/\{[^}]+\}/g, () => `{{${ids.shift()}}}`)),
      {
        ...JSON.parse(fill(JSON.stringify(reference.body ?? {}))),
        ...(reference.stepUp && { currentPassword: PASSWORD }),
      },
      reference.ifMatch ? { "if-match": '"1"' } : {},
    );
  }

  /** The answer without what differs between any two requests: the ids that were sent and the request's own number. */
  const answerOf = ({ status, body }: Answer) =>
    [home, other, "missing"].reduce(
      (text, ending) => text.replaceAll(`_${ending}`, "_id"),
      `${status} ${JSON.stringify({ ...body, traceId: undefined })}`,
    );

  it.each((plan.references as Reference[]).map((r) => [`${r.op} ${JSON.stringify(r.body ?? "")}`, r] as const))(
    "%s",
    async (_, reference) => {
      const missing = await send(reference, "missing");
      const foreign = await send(reference, other);
      expect(answerOf(foreign)).toBe(answerOf(missing));
      // The control: the branch's own record is found, so the answer above was about the branch.
      const own = await send(reference, home);
      if (!reference.sameWhenOwn) expect(answerOf(own)).not.toBe(answerOf(missing));
    },
  );
});
