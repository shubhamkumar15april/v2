// The two daily jobs on a real PostgreSQL 17 (20261228100000_job_reporting.sql): one member that cannot be updated leaves
// the others alone, every failure is recorded, and the health read tells ok, failing and late apart.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { limitTo } from "@/server/platform/data-scope";
import { withDatabase } from "@/server/platform/postgres";
import { troubledJobs } from "@/server/services/job-health";
import { createTestDatabase, hasTestServer, type TestDatabase } from "./support/test-database";

describe.skipIf(!hasTestServer())("the daily jobs", { timeout: 60_000 }, () => {
  let database: TestDatabase;
  const branch = "b_jobs";
  const lifecycle = () => database.admin("SELECT forge.run_membership_lifecycle()", []);
  const runs = (job: string) =>
    database.admin(
      "SELECT status,processed_count,failed_count,safe_error_summary FROM forge.job_runs WHERE branch_id=$1 AND job_type=$2 ORDER BY started_at",
      [branch, job],
    );
  const troubled = async () =>
    (
      await withDatabase(async (db) => {
        await limitTo(db, { purpose: "system" });
        return troubledJobs(db);
      })
    )
      .filter((job) => job.branchId === branch)
      .map(({ job, state, lastError }) => [job, state, lastError]);

  beforeAll(async () => {
    database = await createTestDatabase();
    await database.admin(
      `INSERT INTO forge.branches (id,name,address,time_zone,currency,default_country_code,financial_year_start_month,is_default,version,created_at)
       VALUES ($1,'Jobs','','Asia/Kolkata','INR','+91',4,false,1,now())`,
      [branch],
    );
    await database.admin(
      `INSERT INTO forge.plans (id,branch_id,name,description,active,version,created_at) VALUES ('p_jobs',$1,'Monthly','',true,1,now())`,
      [branch],
    );
    await database.admin(
      `INSERT INTO forge.plan_versions (id,plan_id,version_no,duration_days,price_minor,currency,freeze_allowed,max_freeze_days,effective_from,created_at)
       VALUES ('pv_jobs','p_jobs',1,30,1000,'INR',true,60,'2020-01-01',now())`,
      [],
    );
    await database.admin(
      `INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,status,version,created_at,allow_duplicate_phone)
       SELECT 'mj_'||n,$1,'J-'||n,'Ravi','Rao','active',1,now(),false FROM generate_series(1,3) n`,
      [branch],
    );
    await database.admin(
      `INSERT INTO forge.memberships (id,branch_id,member_id,plan_version_id,start_date,end_date,status,price_minor,currency,created_by,created_at)
       SELECT 'sj_'||n,$1,'mj_'||n,'pv_jobs',current_date-40,current_date-5,'active',1000,'INR','test',now() FROM generate_series(1,3) n`,
      [branch],
    );
  });
  afterAll(() => database?.drop());

  it("saves the other members when one fails, says which, and tries that one again", async () => {
    await database.admin(
      "ALTER TABLE forge.membership_events ADD CONSTRAINT test_refuses CHECK (membership_id<>'sj_2') NOT VALID",
      [],
    );
    await lifecycle();
    expect(await runs("membership_lifecycle")).toEqual([
      { status: "partial", processed_count: 2, failed_count: 1, safe_error_summary: "23514 mj_2" },
    ]);
    const statuses = () =>
      database.admin("SELECT id,status FROM forge.memberships WHERE branch_id=$1 ORDER BY id", [branch]);
    expect(await statuses()).toMatchObject([{ status: "expired" }, { status: "active" }, { status: "expired" }]);
    expect(await troubled()).toEqual([["membership_lifecycle", "failing", "23514 mj_2"]]);

    await database.admin("ALTER TABLE forge.membership_events DROP CONSTRAINT test_refuses", []);
    await lifecycle();
    expect(await statuses()).toMatchObject([{ status: "expired" }, { status: "expired" }, { status: "expired" }]);
    expect((await runs("membership_lifecycle")).at(-1)).toMatchObject({ status: "completed", processed_count: 1 });
    expect(await troubled()).toEqual([]);
  });

  it("records a ledger check that fails, and drops runs older than 30 days", async () => {
    await database.admin(
      `INSERT INTO forge.job_runs (id,branch_id,job_type,started_at,completed_at,effective_from_gym_day,effective_through_gym_day,status,processed_count,failed_count)
       VALUES ('jr_old',$1,'membership_lifecycle',now()-interval '31 days',now()-interval '31 days','2026-01-01','2026-01-01','failed',0,1)`,
      [branch],
    );
    await database.admin(
      "ALTER TABLE forge.job_checkpoints ADD CONSTRAINT test_refuses CHECK (job_type<>'ledger_reconciliation') NOT VALID",
      [],
    );
    await database.admin("SELECT forge.run_maintenance()", []);
    expect(await runs("ledger_reconciliation")).toEqual([
      { status: "failed", processed_count: 0, failed_count: 1, safe_error_summary: "23514" },
    ]);
    expect(await troubled()).toEqual([["ledger_reconciliation", "failing", "23514"]]);
    expect(await database.admin("SELECT 1 FROM forge.job_runs WHERE id='jr_old'", [])).toEqual([]);

    await database.admin("ALTER TABLE forge.job_checkpoints DROP CONSTRAINT test_refuses", []);
    await database.admin("SELECT forge.run_maintenance()", []);
    expect(await troubled()).toEqual([]);
  });

  it("calls a job late once it has not succeeded for 26 hours", async () => {
    await database.admin(
      "UPDATE forge.job_checkpoints SET updated_at=now()-interval '27 hours' WHERE branch_id=$1 AND job_type='membership_lifecycle'",
      [branch],
    );
    expect(await troubled()).toMatchObject([["membership_lifecycle", "late", expect.anything()]]);
  });
});
