// The database's own wall between tenants (infra/supabase/pending/enable_row_level_security.sql), asked directly as the
// application's role: a query that forgets its branch still cannot reach another gym.
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { withDatabase, type Database } from "@/server/platform/postgres";
import { limitTo, type DataScope } from "@/server/platform/data-scope";
import { createTestDatabase, hasTestServer, type TestDatabase } from "./support/test-database";

const pending = path.resolve(__dirname, "../../../../infra/supabase/pending");
const script = (name: string) => readFileSync(path.join(pending, name), "utf8");

describe.skipIf(!hasTestServer())("row-level security", () => {
  let database: TestDatabase;
  const session = (organizationId: string | null, ...branchIds: string[]): DataScope => ({
    purpose: "session",
    organizationId,
    branchIds,
  });
  const as = <T>(scope: DataScope | null, work: (db: Database) => Promise<T>) =>
    withDatabase(async (db) => {
      if (scope) await limitTo(db, scope);
      return work(db);
    });
  const ids = (table: string, scope: DataScope | null, column = "id") =>
    as(scope, async (db) =>
      (await db.rows<{ id: string }>(`SELECT ${column} AS id FROM forge.${table} ORDER BY 1`)).map((row) => row.id),
    );

  beforeAll(async () => {
    vi.stubEnv("FORGE_ROW_SECURITY", "on");
    database = await createTestDatabase();
    await database.admin("INSERT INTO forge.organizations (id,name) VALUES ('org_two','Two') ON CONFLICT DO NOTHING");
    for (const [branch, organization] of [
      ["br_a", "org_main"],
      ["br_b", "org_main"],
      ["br_x", "org_two"],
    ] as const) {
      await database.admin(
        `INSERT INTO forge.branches (id,organization_id,name,time_zone,currency,default_country_code,financial_year_start_month,is_default,version,created_at)
         VALUES ($1,$2,$1::text,'Asia/Kolkata','INR','+91',4,false,1,now())`,
        [branch, organization],
      );
      await database.admin(
        "INSERT INTO forge.settings (branch_id,key,value,version,updated_by,updated_at) VALUES ($1,'policies','{}',1,'test',now())",
        [branch],
      );
      await database.admin(
        `INSERT INTO forge.users (id,email,display_name,role,status,must_change_password,failed_login_count,security_stamp,mfa_enabled,version,created_at)
         VALUES ($1,$1::text||'@example.com',$1::text,'owner','active',false,0,'stamp',false,1,now())`,
        [`us_${branch}`],
      );
      await database.admin("INSERT INTO forge.organization_memberships (organization_id,user_id) VALUES ($1,$2)", [
        organization,
        `us_${branch}`,
      ]);
    }
  }, 120_000);

  afterAll(async () => {
    vi.unstubAllEnvs();
    await database?.drop();
  });

  it("covers every table except the role catalogue", async () => {
    const open = await database.admin<{ name: string }>(
      `SELECT relname AS name FROM pg_class WHERE relnamespace='forge'::regnamespace AND relkind IN ('r','p')
         AND NOT relrowsecurity ORDER BY 1`,
    );
    expect(open.map((row) => row.name)).toEqual(["permissions", "role_permissions", "roles"]);
  });

  it("shows nothing without a scope", async () => {
    for (const table of ["settings", "branches", "users", "organizations"])
      expect(await ids(table, null, table === "settings" ? "branch_id" : "id"), table).toEqual([]);
  });

  it("shows a person their branches and their organization's people, never another gym's", async () => {
    const one = session("org_main", "br_a");
    expect(await ids("settings", one, "branch_id")).toEqual(["br_a"]);
    expect(await ids("branches", one)).toEqual(["br_a", "br_b"]);
    expect(await ids("users", one)).toEqual(["us_br_a", "us_br_b"]);
    expect(await ids("organizations", one)).toEqual(["org_main"]);
    expect(await ids("settings", session("org_main", "br_a", "br_b"), "branch_id")).toEqual(["br_a", "br_b"]);
  });

  it("shows sign-in the accounts but none of a gym's records", async () => {
    const signIn: DataScope = { purpose: "sign-in" };
    expect(await ids("users", signIn)).toHaveLength(3);
    expect(await ids("settings", signIn, "branch_id")).toEqual([]);
  });

  it("changes and adds nothing outside the scope, inside a transaction or not", async () => {
    const one = session("org_main", "br_a");
    const changed = await as(one, (db) =>
      db.rows("UPDATE forge.settings SET version=version+1 WHERE branch_id='br_x' RETURNING branch_id"),
    );
    expect(changed).toEqual([]);
    const add = (db: Database) =>
      db.rows(
        "INSERT INTO forge.settings (branch_id,key,value,version,updated_by,updated_at) VALUES ('br_x','k','{}',1,'test',now())",
      );
    await expect(as(one, add)).rejects.toMatchObject({ code: "42501" });
    await expect(as(one, (db) => db.transaction(() => add(db)))).rejects.toMatchObject({ code: "42501" });
    await expect(
      as(one, (db) => db.rows("INSERT INTO forge.organizations (id,name) VALUES ('org_three','Three')")),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("leaves no scope behind on a shared connection", async () => {
    await as(session("org_main", "br_a"), async (db) => {
      await db.transaction(async () => void (await db.rows("SELECT 1")));
      await db.rows("SELECT 1");
    });
    for (let i = 0; i < 10; i++) expect(await ids("settings", null, "branch_id")).toEqual([]);
  });

  it("keeps the scope after going back to a savepoint, and widens it when told to", async () => {
    await as(session("org_main", "br_a"), (db) =>
      db.transaction(async () => {
        await db.transaction(() => Promise.reject(new Error("undone"))).catch(() => undefined);
        expect(await db.rows("SELECT branch_id FROM forge.settings")).toHaveLength(1);
        await limitTo(db, session("org_main", "br_a", "br_b"));
        expect(await db.rows("SELECT branch_id FROM forge.settings")).toHaveLength(2);
      }),
    );
  });

  it("reports a failed statement once and goes on", async () => {
    await as(session("org_main", "br_a"), async (db) => {
      await expect(db.rows("SELECT 1/0")).rejects.toMatchObject({ code: "22012" });
      expect(await db.one("SELECT 1 AS one")).toEqual({ one: 1 });
    });
  });

  it("is switched off by its undo script, and refuses a table without a policy", async () => {
    await database.admin(script("disable_row_level_security.sql"));
    expect(await ids("settings", null, "branch_id")).toHaveLength(3);
    await database.admin("CREATE TABLE forge.forgotten (id text)");
    await expect(database.admin(script("enable_row_level_security.sql"))).rejects.toThrow(/forgotten/);
    await database.admin("ROLLBACK");
    await database.admin("DROP TABLE forge.forgotten");
    await database.admin(script("enable_row_level_security.sql"));
    expect(await ids("settings", null, "branch_id")).toEqual([]);
  });
});
