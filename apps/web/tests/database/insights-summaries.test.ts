// GET /insights/summary takes days that are over from the daily summaries and everything newer from the records. The
// answer must be the one the records alone give, also when someone saves something for an earlier day afterwards.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/platform/supabase-auth", () => import("./support/fake-auth"));

import type { Client } from "./support/client";
import { useAuthDatabase } from "./support/fake-auth";
import { fakeFetch } from "./support/fake-outside";
import { setUpGym } from "./support/gym";
import { createTestDatabase, hasTestServer, type TestDatabase } from "./support/test-database";

const zone = "Asia/Kolkata";
const today = `(now() AT TIME ZONE '${zone}')::date`;

describe.skipIf(!hasTestServer())("the insights from the daily summaries", { timeout: 60_000 }, () => {
  let database: TestDatabase;
  let owner: Client;
  let branchId = "";

  const read = (period = "30d") => owner.ok("GET", `/insights/summary?period=${period}`);
  /** One payment, expense and visit `ago` days back, saved `savedAgo` before now. */
  const record = async (id: string, ago: number, savedAgo: string, amount: number, branch = branchId) => {
    await database.admin(
      `INSERT INTO forge.payments (id,branch_id,member_id,amount_minor,currency,method,received_at,recorded_by,created_at)
       VALUES ('p_'||$1::text,$2,'m_'||$2,$3,'INR','cash',(${today}-$4::int)::timestamp AT TIME ZONE '${zone}'+interval '1 minute','test',now()-$5::interval)`,
      [id, branch, amount, ago, savedAgo],
    );
    await database.admin(
      `INSERT INTO forge.expenses (id,branch_id,category,amount_minor,currency,expense_date,supplier,created_by,created_at)
       VALUES ('e_'||$1::text,$2,'Rent',$3,'INR',${today}-$4::int,'Test','test',now()-$5::interval)`,
      [id, branch, amount / 10, ago, savedAgo],
    );
    await database.admin(
      `INSERT INTO forge.attendance (id,branch_id,member_id,checked_in_at,gym_day,source,recorded_by,created_at)
       VALUES ('v_'||$1::text,$2,'m_'||$2,(${today}-$3::int)::timestamp AT TIME ZONE '${zone}'+interval '1 minute',${today}-$3::int,'device','test',now()-$4::interval)`,
      [id, branch, ago, savedAgo],
    );
  };
  /** What the summary job writes, here from the records saved before `ago`. */
  const summarise = async (ago: string) => {
    await database.admin("DELETE FROM forge.analytics_daily");
    await database.admin(
      `INSERT INTO forge.analytics_daily (branch_id,day,gross_payments_minor,refunds_minor,expenses_minor,check_ins,computed_at)
       SELECT b.id,d.day,
         coalesce((SELECT sum(amount_minor) FROM forge.payments WHERE branch_id=b.id AND created_at<t.at AND (received_at AT TIME ZONE '${zone}')::date=d.day),0),
         coalesce((SELECT sum(amount_minor) FROM forge.refunds WHERE branch_id=b.id AND created_at<t.at AND (created_at AT TIME ZONE '${zone}')::date=d.day),0),
         coalesce((SELECT sum(amount_minor) FROM forge.expenses WHERE branch_id=b.id AND created_at<t.at AND expense_date=d.day),0),
         (SELECT count(*) FROM forge.attendance WHERE branch_id=b.id AND created_at<t.at AND gym_day=d.day),t.at
       FROM forge.branches b, (SELECT now()-$1::interval AS at) t, (SELECT ${today}-n AS day FROM generate_series(0,60) n) d`,
      [ago],
    );
    await database.admin(
      `INSERT INTO forge.analytics_rollup_state (branch_id,watermark,last_run_at,last_run_ms,last_days_recomputed)
       SELECT id,now()-$1::interval,now(),1,1 FROM forge.branches
       ON CONFLICT (branch_id) DO UPDATE SET watermark=EXCLUDED.watermark`,
      [ago],
    );
  };

  beforeAll(async () => {
    vi.stubEnv("FORGE_APP_SECRET", randomBytes(32).toString("base64url"));
    vi.stubGlobal("fetch", fakeFetch);
    database = await createTestDatabase();
    useAuthDatabase(database);
    ({ owner, branchId } = await setUpGym(database, `Test-${randomBytes(12).toString("base64url")}`));
    await database.admin(
      `INSERT INTO forge.branches SELECT (jsonb_populate_record(b, '{"id":"br_other","name":"Other","is_default":false}')).*
       FROM forge.branches b WHERE b.id=$1`,
      [branchId],
    );
    await database.admin(
      `INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,status,version,created_at,allow_duplicate_phone)
       SELECT 'm_'||id,id,'T-1','Test','Member','active',1,now(),false FROM forge.branches`,
    );
    for (const ago of [45, 29, 12, 6, 1]) await record(`old${ago}`, ago, `${ago} days`, 1000 * ago);
    await record("other", 12, "12 days", 990_000, "br_other");
    await database.admin(
      `INSERT INTO forge.refunds (id,branch_id,payment_id,amount_minor,reason,approved_by,created_by,created_at)
       SELECT 'r_'||n,$1,'p_old12',n+1,'Test','test','test',now()-n*interval '1 day' FROM (VALUES (10),(3),(0)) x(n)`,
      [branchId],
    );
  }, 180_000);
  afterAll(async () => {
    await database?.drop();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("gives the answer of the records, with days that are over from the summaries", async () => {
    // Saved after the summary was made, for today and for earlier days, one of them a day it already holds.
    await record("today", 0, "0 minutes", 500);
    await record("late12", 12, "5 minutes", 70);
    await record("late20", 20, "5 minutes", 80);
    // Just before the summary: it is in there already and must not count twice.
    await record("edge", 6, "125 minutes", 90);
    const periods = ["7d", "30d", "90d", "ytd"];
    const live = await Promise.all(periods.map(read));
    expect(live[1]).toMatchObject({
      grossPaymentsMinor: 48_740,
      refundsMinor: 16,
      netExpensesMinor: 4874,
      checkInsCount: 8,
      previous: { grossPaymentsMinor: 45_000, refundsMinor: 0, netExpensesMinor: 4500, checkInsCount: 1 },
    });
    // The days add up to the totals, and a financial year is not compared.
    for (const answer of live) {
      const money = answer.moneySeries.reduce(
        (sum: number, point: { netCashCollectedMinor: number }) => sum + point.netCashCollectedMinor,
        0,
      );
      expect(money).toBe(answer.netCashCollectedMinor);
    }
    expect(live[3].previous).toBeUndefined();

    await summarise("2 hours");
    expect(await Promise.all(periods.map(read))).toEqual(live);

    // The summaries are really used: a day nobody touched shows what they say, a day with a late record does not.
    await database.admin(
      `UPDATE forge.analytics_daily SET gross_payments_minor=gross_payments_minor+1 WHERE branch_id=$1 AND day IN (${today}-29,${today}-12)`,
      [branchId],
    );
    expect((await read()).grossPaymentsMinor).toBe(48_741);
  });

  it("stays exact while the job is behind, and leaves the summaries after a week", async () => {
    await database.admin("DELETE FROM forge.analytics_rollup_state");
    const live = await read();
    await summarise("3 days");
    expect(await read()).toEqual(live);
    await database.admin("UPDATE forge.analytics_daily SET gross_payments_minor=0");
    expect((await read()).grossPaymentsMinor).toBeLessThan(live.grossPaymentsMinor);
    await database.admin("UPDATE forge.analytics_rollup_state SET watermark=now()-interval '8 days'");
    expect(await read()).toEqual(live);
  });
});
