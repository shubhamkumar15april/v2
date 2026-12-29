// Cash saved at the very moment the cash desk closes, on a real PostgreSQL: it must count in one of the two days.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/platform/supabase-auth", () => import("./support/fake-auth"));

import type { Client } from "./support/client";
import { useAuthDatabase } from "./support/fake-auth";
import { fakeFetch } from "./support/fake-outside";
import { setUpGym } from "./support/gym";
import { createTestDatabase, hasTestServer, type TestDatabase } from "./support/test-database";

const password = `Test-${randomBytes(12).toString("base64url")}`;

describe.skipIf(!hasTestServer())("closing the cash desk", { timeout: 30_000 }, () => {
  let database: TestDatabase;
  let owner: Client;
  let branchId: string;

  beforeAll(async () => {
    vi.stubEnv("FORGE_APP_SECRET", randomBytes(32).toString("base64url"));
    vi.stubGlobal("fetch", fakeFetch);
    database = await createTestDatabase();
    useAuthDatabase(database);
    ({ owner, branchId } = await setUpGym(database, password));
    await database.admin(
      `INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,status,version,created_at,allow_duplicate_phone)
       VALUES ('mem_cash',$1,'M-900001','Asha','Rao','active',1,now(),false)`,
      [branchId],
    );
  }, 90_000);

  afterAll(async () => {
    await database?.drop();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("makes cash wait for it, and counts that cash after it", async () => {
    await owner.ok("PUT", "/cash-desk", { status: "open", openingFloatMinor: 0 });
    await database.admin("BEGIN");
    await database.admin("SELECT id FROM forge.cash_sessions WHERE branch_id=$1 FOR UPDATE", [branchId]);

    let saved = false;
    const paying = owner
      .ok("POST", "/payments", { memberId: "mem_cash", amountMinor: 20_000, currency: "INR", method: "cash" })
      .then(() => (saved = true));
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(saved).toBe(false);

    await database.admin(
      `UPDATE forge.cash_sessions SET status='closed',cash_in_minor=0,cash_out_minor=0,expected_minor=0,counted_minor=0,
         variance_minor=0,closed_by=opened_by,closed_at=$2 WHERE branch_id=$1`,
      // The app's clock, as the app itself uses: the database's may be a little ahead of it.
      [branchId, new Date(Date.now() - 2)],
    );
    await database.admin("COMMIT");
    await paying;

    const rows = await database.admin(
      "SELECT p.id FROM forge.payments p JOIN forge.cash_sessions s ON s.branch_id=p.branch_id AND p.created_at>s.closed_at WHERE p.branch_id=$1",
      [branchId],
    );
    expect(rows).toHaveLength(1);
  });

  it("counts cash saved with an earlier date, and tells the management about a shortage", async () => {
    await owner.ok("PUT", "/cash-desk", { status: "open", openingFloatMinor: 1_000 });
    await owner.ok("POST", "/payments", {
      memberId: "mem_cash",
      amountMinor: 30_000,
      currency: "INR",
      method: "cash",
      receivedAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
    });
    await owner.ok("PUT", "/cash-desk", { status: "closed", countedMinor: 6_000, note: "Counted twice" });
    const [closed] = await database.admin(
      "SELECT cash_in_minor::int AS cash_in,variance_minor::int AS variance FROM forge.cash_sessions ORDER BY opened_at DESC LIMIT 1",
    );
    expect(closed).toEqual({ cash_in: 30_000, variance: -25_000 });
    expect((await owner.ok("GET", "/alerts")).cashShortages).toMatchObject({
      count: 1,
      items: [{ shortMinor: 25_000, closedByName: "Owner" }],
    });
  });
});
