// Every list that used to stop at a fixed number: read page by page, it must give each row once, in the order of the
// whole list. The rows share milliseconds but not microseconds, and their ids run against the microseconds, because a
// cursor holds milliseconds while PostgreSQL sorts by microseconds.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/platform/supabase-auth", () => import("./support/fake-auth"));

import type { Body, Client } from "./support/client";
import { useAuthDatabase } from "./support/fake-auth";
import { fakeFetch } from "./support/fake-outside";
import { setUpGym } from "./support/gym";
import { createTestDatabase, hasTestServer, type TestDatabase } from "./support/test-database";

const COUNT = 11;
/** One row for each number from 1 to COUNT, with its id, its time `at` and the branch as $1. */
const rows = `(SELECT n, 'r'||lpad(((n*7)%${COUNT + 1})::text,2,'0') AS id,
    date_trunc('hour',now()) - interval '10 days' + make_interval(secs => (n/4)*0.001 + (n%4)*0.0001) AS at
  FROM generate_series(1,${COUNT}) n) r`;

const seeds = [
  `INSERT INTO forge.trainers (id,branch_id,name,specialty,status,version,created_at)
   SELECT id,$1,'Coach '||(n%3),'','active',1,at FROM ${rows}`,
  `INSERT INTO forge.plans (id,branch_id,name,description,active,version,created_at)
   SELECT id,$1,'Plan '||(n%3),'',true,1,at FROM ${rows}`,
  `INSERT INTO forge.announcements (id,branch_id,title,body,audience,publish_at,version,created_by,created_at)
   SELECT id,$1,'Title','Body','members',at,1,'test',at FROM ${rows}`,
  `INSERT INTO forge.assets (id,branch_id,asset_tag,name,location,status,version,created_at)
   SELECT id,$1,'TAG-'||(n*7%${COUNT + 1}),'Asset','Floor','in_service',1,at FROM ${rows}`,
  `INSERT INTO forge.complaints (id,branch_id,category,priority,subject,details,status,resolution,created_by,created_at,updated_at)
   SELECT id,$1,'other','low','Subject','Details',(ARRAY['open','in_progress','resolved','closed'])[n%4+1],'Done','test',at,at
   FROM ${rows}`,
  `INSERT INTO forge.users (id,email,display_name,role,status,must_change_password,failed_login_count,
     security_stamp,mfa_enabled,version,created_at)
   SELECT 'u_'||id,id||'@staff.test','Staff','trainer','active',false,0,'',false,1,at FROM ${rows} WHERE $1<>''`,
  `INSERT INTO forge.organization_memberships (organization_id,user_id) SELECT 'org_main','u_'||id FROM ${rows} WHERE $1<>''`,
  `INSERT INTO forge.staff_shifts (id,branch_id,user_id,starts_at,ends_at,created_by,created_at)
   SELECT id,$1,'u_'||id,at+interval '10 days',at+interval '10 days 1 hour','test',at FROM ${rows}`,
  `INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,status,version,created_at,allow_duplicate_phone)
   SELECT kind||id,$1,kind||n,'Test',kind,'active',1,at,false FROM ${rows}, unnest(ARRAY['away','past']) kind`,
  `INSERT INTO forge.memberships (id,branch_id,member_id,plan_version_id,start_date,end_date,status,price_minor,currency,created_by,created_at)
   SELECT kind||id,$1,kind||id,'none',end_date-30,end_date,status,1,'INR','test',at
   FROM ${rows}, (VALUES ('away',current_date+30,'active'),('past',current_date-2000,'expired')) m(kind,end_date,status)`,
  // Three members never checked in: they come first and have no time to continue from.
  `INSERT INTO forge.attendance (id,branch_id,member_id,checked_in_at,gym_day,source,recorded_by,created_at)
   SELECT id,$1,'away'||id,at-interval '30 days',(at-interval '30 days')::date,'manual','test',at FROM ${rows} WHERE n>3`,
  `INSERT INTO forge.assessments (id,branch_id,member_id,assessed_on,assessor_user_id,measures,consent_id,created_at)
   SELECT id,$1,'past'||id,current_date-2000,'test','{}','none',at FROM ${rows}`,
  `INSERT INTO forge.deletion_requests (id,branch_id,member_id,requested_by_user_id,reason,status,created_at)
   SELECT id,$1,'past'||id,'test','Moved away','pending',at FROM ${rows}`,
  `INSERT INTO forge.reconciliation_incidents (id,branch_id,detected_at,category,entity_type,entity_id,details,status)
   SELECT id,$1,at,'test','payment',id,'{}','open' FROM ${rows}`,
  `INSERT INTO forge.reminder_jobs (id,branch_id,member_id,channel,template_key,recipient,created_by,created_at)
   SELECT id,$1,'away'||id,'sms','renewal','-','test',at FROM ${rows}`,
  `INSERT INTO forge.payment_webhook_events (id,branch_id,provider,external_event_id,event_type,signature_verified,reconciliation_status,received_at)
   SELECT id,$1,'razorpay',id,'payment.captured',true,'recorded',at FROM ${rows}`,
  // Punches at the same second, so that the time they were stored decides.
  `INSERT INTO forge.biometric_punch_events (id,branch_id,device_serial,external_user_id,punch_time_raw,punch_at,ingest_status,created_at)
   SELECT id,$1,'SN1',id,id,date_trunc('hour',at)+make_interval(secs => n%2),'unmapped',at FROM ${rows}`,
];

describe.skipIf(!hasTestServer())("lists read page by page", { timeout: 60_000 }, () => {
  let database: TestDatabase;
  let owner: Client;

  beforeAll(async () => {
    vi.stubEnv("FORGE_APP_SECRET", randomBytes(32).toString("base64url"));
    vi.stubGlobal("fetch", fakeFetch);
    database = await createTestDatabase();
    useAuthDatabase(database);
    const gym = await setUpGym(database, `Test-${randomBytes(12).toString("base64url")}`);
    owner = gym.owner;
    await database.admin("SET session_replication_role=replica");
    for (const seed of seeds) await database.admin(seed, [gym.branchId]);
    await database.admin("SET session_replication_role=origin");
  }, 60_000);

  afterAll(async () => {
    await database?.drop();
  });

  const period = `from=${new Date(Date.now() - 86_400_000).toISOString()}&to=${new Date(Date.now() + 86_400_000).toISOString()}`;
  it.each([
    ["/trainers?"],
    ["/plans?"],
    ["/announcements?"],
    ["/assets?"],
    ["/complaints?"],
    ["/complaints?status=open&", 2],
    [`/shifts?${period}&`],
    ["/members/inactive?days=14&"],
    ["/members/deletion-requests?"],
    ["/retention/due?"],
    ["/admin/reconciliation-incidents?"],
    ["/integrations/biometrics/punches?status=needs_review&"],
    ["/integrations/providers?", COUNT, "reminders", "remindersCursor", "nextRemindersCursor"],
    ["/integrations/providers?", COUNT, "paymentEvents", "eventsCursor", "nextEventsCursor"],
  ] as [string, number?, string?, string?, string?][])(
    "%s",
    async (path, count = COUNT, list = "items", cursorName = "cursor", next = "nextCursor") => {
      const idOf = (row: Body) => row.id ?? row.memberId;
      const whole = await owner.ok("GET", `${path}limit=100`);
      const ids = (whole[list] as Body[]).map(idOf);
      expect(ids).toHaveLength(count);
      expect(whole[next]).toBeNull();

      const paged: string[] = [];
      let cursor: string | null = null;
      do {
        const after: string = cursor ? `&${cursorName}=${encodeURIComponent(cursor)}` : "";
        const page: Body = await owner.ok("GET", `${path}limit=2${after}`);
        expect(page[list].length).toBeLessThanOrEqual(2);
        paged.push(...(page[list] as Body[]).map(idOf));
        cursor = page[next];
      } while (cursor && paged.length <= COUNT);
      expect(paged).toEqual(ids);
    },
  );

  it("refuses a cursor that belongs to another list or another filter", async () => {
    const { nextCursor } = await owner.ok("GET", "/complaints?limit=2");
    for (const path of ["/complaints?status=open", "/trainers?limit=2", "/assets?limit=2"]) {
      const answer = await owner.send("GET", `${path}&cursor=${encodeURIComponent(nextCursor)}`);
      expect(answer.status).toBe(400);
    }
  });
});
