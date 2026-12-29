// The members list writes the access-status rule out in SQL (server/features/member-status.ts). Here it is compared with
// forge.member_access_status() for every pair of memberships a member can have, with and without a grace period.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/platform/supabase-auth", () => import("./support/fake-auth"));

import { memberStatusFilters } from "@/server/features/member-status";
import type { Client } from "./support/client";
import { useAuthDatabase } from "./support/fake-auth";
import { fakeFetch } from "./support/fake-outside";
import { setUpGym } from "./support/gym";
import { createTestDatabase, hasTestServer, type TestDatabase } from "./support/test-database";

/** status, first day and last day, counted from today */
const memberships = [
  ["active", -10, 20],
  ["active", -30, 0],
  ["active", -30, -1],
  ["active", -30, -2],
  ["active", -30, -3],
  ["active", 1, 30],
  ["frozen", -10, 20],
  ["scheduled", 0, 30],
  ["scheduled", 1, 30],
  ["expired", -60, -30],
  ["cancelled", -10, 20],
] as const;

describe.skipIf(!hasTestServer())("the status of the members in the list", { timeout: 60_000 }, () => {
  let database: TestDatabase;
  let owner: Client;
  let branchId: string;

  beforeAll(async () => {
    vi.stubEnv("FORGE_APP_SECRET", randomBytes(32).toString("base64url"));
    vi.stubGlobal("fetch", fakeFetch);
    database = await createTestDatabase();
    useAuthDatabase(database);
    ({ owner, branchId } = await setUpGym(database, `Test-${randomBytes(12).toString("base64url")}`));

    // Pairs that overlap cannot be saved, but the rule must not depend on that.
    await database.admin("ALTER TABLE forge.memberships DROP CONSTRAINT excl_memberships_no_overlap");
    await database.admin("ALTER TABLE forge.memberships DISABLE TRIGGER ALL");
    const none: (readonly [string, number, number])[][] = [[]];
    const sets = none.concat(
      memberships.map((one) => [one]),
      memberships.flatMap((one, i) => memberships.slice(i + 1).map((two) => [one, two])),
    );
    const members = sets.flatMap((set, i) =>
      ["active", "inactive"].map((status) => ({ id: `mem_${status}_${String(i).padStart(3, "0")}`, status, set })),
    );
    await database.admin(
      `INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,status,version,created_at,allow_duplicate_phone)
       SELECT x->>'id',$1,'T-'||n,'Test',x->>'id',x->>'status',1,now()-interval '1 minute',false
       FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS t(x,n)`,
      [branchId, JSON.stringify(members)],
    );
    await database.admin(
      `INSERT INTO forge.memberships
         (id,branch_id,member_id,plan_version_id,start_date,end_date,status,price_minor,currency,created_by,created_at)
       SELECT 'ms_'||n,$1,x->>0,'none',day+(x->>2)::int,day+(x->>3)::int,x->>1,1,'INR','test',now()
       FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS t(x,n),
         (SELECT (now() AT TIME ZONE time_zone)::date AS day FROM forge.branches WHERE id=$1) b`,
      [branchId, JSON.stringify(members.flatMap(({ id, set }) => set.map((one) => [id, ...one])))],
    );
  }, 60_000);

  afterAll(async () => {
    await database?.drop();
  });

  const list = async (query: string) => {
    const found: Record<string, string> = {};
    let cursor = "";
    do {
      const page = await owner.ok(
        "GET",
        `/members?limit=25${query}${cursor && `&cursor=${encodeURIComponent(cursor)}`}`,
      );
      for (const item of page.items) {
        expect(found[item.id], `${item.id} listed twice`).toBeUndefined();
        found[item.id] = item.accessStatus;
      }
      cursor = page.nextCursor ?? "";
    } while (cursor);
    return found;
  };

  it.each([0, 2])("matches the database's own rule, with %i grace days", async (graceDays) => {
    await database.admin(
      `INSERT INTO forge.settings (branch_id,key,value,version,updated_by,updated_at)
       VALUES ($1,'policies',jsonb_build_object('graceDays',$2::int),1,'test',now())
       ON CONFLICT (branch_id,key) DO UPDATE SET value=forge.settings.value||excluded.value`,
      [branchId, graceDays],
    );
    const rows = await database.admin<{ id: string; status: string }>(
      `SELECT m.id,CASE WHEN m.status='inactive' THEN 'inactive' ELSE forge.member_access_status(m.branch_id,m.id,
         (now() AT TIME ZONE b.time_zone)::date) END AS status
       FROM forge.members m JOIN forge.branches b ON b.id=m.branch_id WHERE m.branch_id=$1`,
      [branchId],
    );
    const expected = (keep: (status: string) => boolean) =>
      Object.fromEntries(rows.filter((row) => keep(row.status)).map((row) => [row.id, row.status]));
    expect(new Set(rows.map((row) => row.status)).size).toBe(6);

    // The membership status report writes the same rule out for the whole branch.
    const report = await owner.ok("GET", "/reports/membership_status");
    const byCode = await database.admin<{ code: string; status: string }>(
      `SELECT m.member_code AS code,CASE WHEN m.status='inactive' THEN 'inactive' ELSE
         forge.member_access_status(m.branch_id,m.id,(now() AT TIME ZONE b.time_zone)::date) END AS status
       FROM forge.members m JOIN forge.branches b ON b.id=m.branch_id WHERE m.branch_id=$1`,
      [branchId],
    );
    const reported = report.rows as { memberCode: string; accessStatus: string }[];
    expect(Object.fromEntries(reported.map((row) => [row.memberCode, row.accessStatus]))).toEqual(
      Object.fromEntries(byCode.map((row) => [row.code, row.status])),
    );

    expect(await list("")).toEqual(expected((status) => status !== "inactive"));
    expect(await list("&q=mem_")).toEqual(expected(() => true));
    for (const filter of memberStatusFilters) {
      const wanted = expected((status) =>
        filter === "not_active" ? !["active", "scheduled"].includes(status) : status === filter,
      );
      expect(Object.keys(wanted).length, filter).toBeGreaterThan(0);
      expect(await list(`&status=${filter}`), filter).toEqual(wanted);
    }
  });
});
