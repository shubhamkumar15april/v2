// The owner's comparison (GET /branches/overview) reads the records or the daily rollups. Both must give the same
// figures, and the rollups may only be used while every branch has fresh ones.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/platform/supabase-auth", () => import("./support/fake-auth"));

import type { Client } from "./support/client";
import { useAuthDatabase } from "./support/fake-auth";
import { fakeFetch } from "./support/fake-outside";
import { setUpGym } from "./support/gym";
import { createTestDatabase, hasTestServer, type TestDatabase } from "./support/test-database";

describe.skipIf(!hasTestServer())("the comparison of all branches", { timeout: 60_000 }, () => {
  let database: TestDatabase;
  let owner: Client;
  let branchId: string;

  beforeAll(async () => {
    vi.stubEnv("FORGE_APP_SECRET", randomBytes(32).toString("base64url"));
    vi.stubGlobal("fetch", fakeFetch);
    database = await createTestDatabase();
    useAuthDatabase(database);
    ({ owner, branchId } = await setUpGym(database, `Test-${randomBytes(12).toString("base64url")}`));
    for (const [id, name, currency] of [
      ["br_south", "South", "INR"],
      ["br_dubai", "Dubai", "AED"],
    ]) {
      await database.admin(
        `INSERT INTO forge.branches SELECT (jsonb_populate_record(b, jsonb_build_object('id',$1::text,'name',$2::text,
           'currency',$3::text,'is_default',false))).* FROM forge.branches b WHERE b.id=$4`,
        [id, name, currency, branchId],
      );
      // As when Forge creates a branch: its Owner may open it.
      await database.admin(
        "INSERT INTO forge.user_branches (user_id,branch_id) SELECT user_id,$1 FROM forge.user_branches WHERE branch_id=$2",
        [id, branchId],
      );
    }
    for (const [i, id] of [branchId, "br_south", "br_dubai"].entries()) {
      const n = i + 1;
      await database.admin(
        `INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,status,version,created_at,allow_duplicate_phone)
         VALUES ('mem_'||$1,$1,'T-1','Test','Member','active',1,now(),false)`,
        [id],
      );
      await database.admin(
        `INSERT INTO forge.payments (id,branch_id,member_id,amount_minor,currency,method,received_at,recorded_by,created_at)
         SELECT 'pay_'||$1||x.n,$1,'mem_'||$1,x.amount,currency,'cash',now()-x.ago,'test',now()
         FROM forge.branches, (VALUES (1,$2::bigint,interval '0'),(2,777::bigint,interval '70 days')) x(n,amount,ago) WHERE id=$1`,
        [id, 1000 * n],
      );
      await database.admin(
        `INSERT INTO forge.refunds (id,branch_id,payment_id,amount_minor,reason,approved_by,created_by,created_at)
         VALUES ('rfd_'||$1,$1,'pay_'||$1||'1',100,'test','test','test',now())`,
        [id],
      );
      await database.admin(
        `INSERT INTO forge.expenses (id,branch_id,category,amount_minor,currency,expense_date,supplier,created_by,created_at)
         SELECT 'exp_'||$1,$1,'Rent',$2,currency,(now() AT TIME ZONE time_zone)::date,'Test','test',now()
         FROM forge.branches WHERE id=$1`,
        [id, 300 * n],
      );
    }
  }, 60_000);

  afterAll(async () => {
    await database?.drop();
  });

  const read = () => owner.ok("GET", "/branches/overview?period=last-30-days");

  it("adds up each currency on its own, from the records when there are no rollups", async () => {
    const answer = await read();
    expect(answer).toMatchObject({ source: "live", asOf: answer.generatedAt });
    expect(answer.items).toHaveLength(3);
    expect(answer.totals).toHaveLength(2);
    expect(answer.totals).toEqual([
      expect.objectContaining({
        currency: "INR",
        branches: 2,
        paymentsMinor: 3000,
        refundsMinor: 200,
        expensesMinor: 900,
      }),
      expect.objectContaining({
        currency: "AED",
        branches: 1,
        paymentsMinor: 3000,
        refundsMinor: 100,
        expensesMinor: 900,
      }),
    ]);
    expect(answer.totals[0]).toMatchObject({ newMembers: 2, checkIns: 0, activeMembers: 0 });
  });

  it("gives the same figures from the rollups, and leaves them when one branch's are old or missing", async () => {
    const live = await read();
    await database.admin(
      `INSERT INTO forge.analytics_daily (branch_id,day,gross_payments_minor,refunds_minor,expenses_minor,new_members,computed_at)
       SELECT b.id,(now() AT TIME ZONE b.time_zone)::date,(SELECT amount_minor FROM forge.payments WHERE id='pay_'||b.id||'1'),
         100,(SELECT amount_minor FROM forge.expenses WHERE id='exp_'||b.id),1,now() FROM forge.branches b
       UNION ALL SELECT id,current_date-70,777,0,0,0,now() FROM forge.branches`,
    );
    const rolledUp = (ago: string) =>
      database.admin(
        `INSERT INTO forge.analytics_rollup_state (branch_id,watermark,last_run_at,last_run_ms,last_days_recomputed)
         SELECT id,'2026-01-02T03:04:05Z',now()-$1::interval,1,1 FROM forge.branches
         ON CONFLICT (branch_id) DO UPDATE SET last_run_at=EXCLUDED.last_run_at`,
        [ago],
      );
    await rolledUp("85 minutes");
    const fast = await read();
    expect(fast).toMatchObject({ source: "rollup", asOf: "2026-01-02T03:04:05.000Z" });
    expect(fast.items).toEqual(live.items);
    expect(fast.totals).toEqual(live.totals);

    await database.admin("DELETE FROM forge.analytics_rollup_state WHERE branch_id='br_dubai'");
    expect((await read()).source).toBe("live");
    await rolledUp("91 minutes");
    expect((await read()).source).toBe("live");
  });
});
