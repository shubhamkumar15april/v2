// The move from one role per account to assignments in an organization: on a database that already holds accounts,
// twice, and back again.
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

// @ts-expect-error -- a plain script without types
import { checkOrganizationHead, nameOrganizationHead } from "../../scripts/organization-head.mjs";
import { createTestDatabase, hasTestServer, type TestDatabase } from "./support/test-database";

const supabase = path.resolve(import.meta.dirname, "../../../../infra/supabase");
const sql = (file: string) => readFileSync(path.join(supabase, file), "utf8");
const tables = "migrations/20261229090000_organizations.sql";
const backfill = "migrations/20261229091000_organization_backfill.sql";
const later = [
  "migrations/20261229092000_email_verified.sql",
  "migrations/20261229093000_row_level_security_policies.sql",
  "migrations/20261229100000_access_safety.sql",
  "migrations/20261229110000_approvals.sql",
];

/** id, role, status, day they joined, branches */
const people: [string, string, string, number, string[]][] = [
  ["u_gone", "owner", "disabled", 1, ["b1", "b2"]],
  ["u_head", "owner", "active", 2, ["b1"]],
  ["u_owner", "owner", "active", 3, ["b2"]],
  ["u_manager", "manager", "active", 4, ["b1", "b2"]],
  ["u_desk", "reception", "active", 5, ["b1"]],
  ["u_trainer", "trainer", "active", 6, ["b2"]],
  ["u_member", "member", "active", 7, ["b1"]],
  ["u_nowhere", "reception", "active", 8, []],
];

describe.skipIf(!hasTestServer())("moving accounts into an organization", { timeout: 60_000 }, () => {
  let database: TestDatabase;
  const run = async (file: string) => {
    await database.admin(sql(file));
    await database.admin("RESET ALL");
  };
  const assignments = () =>
    database.admin<{ line: string }>(
      `SELECT user_id||' '||role_key||' '||coalesce(branch_id,'everywhere') AS line FROM forge.role_assignments
       WHERE revoked_at IS NULL ORDER BY 1`,
    );

  beforeAll(async () => {
    database = await createTestDatabase({ upTo: "20261228110000_invoice_issued_details.sql" });
    for (const [index, branch] of ["b1", "b2"].entries())
      await database.admin(
        `INSERT INTO forge.branches (id,name,time_zone,currency,default_country_code,financial_year_start_month,version,is_default,created_at)
         VALUES ($1,$2,'Asia/Kolkata','INR','91',4,1,$3,now())`,
        [branch, `Branch ${branch}`, index === 0],
      );
    for (const [id, role, status, joined, branches] of people) {
      const auth = `00000000-0000-4000-8000-00000000000${joined}`;
      await database.admin("INSERT INTO auth.users (id,email) VALUES ($1,$2)", [auth, `${id}@example.test`]);
      await database.admin(
        `INSERT INTO forge.users (id,email,display_name,auth_user_id,role,status,must_change_password,failed_login_count,security_stamp,version,created_at)
         VALUES ($1::text,$2,$1::text,$3,$4,$5,false,0,'s',1,'2026-01-01'::timestamptz+$6*interval '1 day')`,
        [id, `${id}@example.test`, auth, role, status, joined],
      );
      for (const branch of branches)
        await database.admin("INSERT INTO forge.user_branches (user_id,branch_id) VALUES ($1,$2)", [id, branch]);
    }
    await run(tables);
    await run(backfill);
  }, 60_000);
  afterAll(async () => {
    await database?.drop();
  });

  const expected = [
    "u_desk reception b1",
    "u_gone owner everywhere",
    "u_head owner everywhere",
    "u_manager manager b1",
    "u_manager manager b2",
    "u_member member b1",
    "u_owner owner everywhere",
    "u_trainer trainer b2",
  ];

  it("gives everybody the access they had, once", async () => {
    expect((await assignments()).map((row) => row.line)).toEqual(expected);
    const [counts] = await database.admin(
      `SELECT (SELECT count(*)::int FROM forge.users) AS users,
         (SELECT count(*)::int FROM forge.organization_memberships) AS memberships,
         (SELECT count(*)::int FROM forge.branches WHERE organization_id='org_main') AS branches,
         (SELECT name FROM forge.organizations) AS name,
         (SELECT count(*)::int FROM forge.user_branches WHERE user_id IN ('u_head','u_owner')) AS "ownerBranches"`,
    );
    expect(counts).toEqual({ users: 8, memberships: 8, branches: 2, name: "Branch b1", ownerBranches: 4 });
  });

  it("adds nothing when it runs again, and keeps later decisions", async () => {
    await database.admin("UPDATE forge.role_assignments SET revoked_at=now() WHERE user_id='u_desk'");
    await run(tables);
    await run(backfill);
    expect((await assignments()).map((row) => row.line)).toEqual(expected.filter((line) => !line.startsWith("u_desk")));
  });

  it("chooses no Organization Head by itself, and takes only an active Owner who is named, once", async () => {
    const client = {
      query: async (text: string, values?: unknown[]) => {
        const rows = await database.admin(text, values);
        return { rows, rowCount: rows.length };
      },
    };
    const heads = () => assignments().then((rows) => rows.map((r) => r.line).filter((line) => /org_head/.test(line)));
    await expect(checkOrganizationHead(client)).rejects.toThrow("No Organization Head is named yet");
    await expect(nameOrganizationHead(client, undefined)).rejects.toThrow("Say who the first Organization Head is");
    for (const name of ["u_gone", "u_manager", "nobody"])
      await expect(nameOrganizationHead(client, `${name}@example.test`)).rejects.toThrow("not the email of an active");
    expect(await heads()).toEqual([]);
    await nameOrganizationHead(client, "U_Owner@example.test");
    await checkOrganizationHead(client);
    expect(await heads()).toEqual(["u_owner org_head everywhere"]);
    await expect(nameOrganizationHead(client, "u_head@example.test")).rejects.toThrow("already has an");
    const [audit] = await database.admin("SELECT entity_id FROM forge.audit_events WHERE action='role.assigned'");
    expect(audit).toEqual({ entity_id: "u_owner" });
    await run(backfill);
    expect(await heads()).toEqual(["u_owner org_head everywhere"]);
  });

  it("does not let an assignment cross organizations, places or roles", async () => {
    await database.admin("INSERT INTO forge.organizations (id,name) VALUES ('org_two','Two')");
    const add = (organization: string, role: string, branch: string | null) =>
      database.admin(
        `INSERT INTO forge.role_assignments (id,organization_id,user_id,role_key,branch_id) VALUES ('ras_x',$1,'u_desk',$2,$3)`,
        [organization, role, branch],
      );
    await database.admin(
      "INSERT INTO forge.organization_memberships (organization_id,user_id) VALUES ('org_two','u_desk')",
    );
    await expect(add("org_two", "manager", "b1")).rejects.toThrow("FK_role_assignments_branches");
    await expect(add("org_main", "reception", null)).rejects.toThrow("CK_role_assignments_scope");
    await expect(add("org_main", "org_head", "b1")).rejects.toThrow("CK_role_assignments_scope");
    await database.admin(
      `INSERT INTO forge.role_assignments (id,organization_id,user_id,role_key,branch_id) VALUES ('ras_y','org_main','u_desk','reception','b2')`,
    );
    await expect(add("org_main", "reception", "b2")).rejects.toThrow("IX_role_assignments_live");
  });

  it("can be taken back without touching accounts, also with row-level security on", async () => {
    for (const file of later) await run(file);
    await database.admin("ALTER TABLE forge.users ENABLE ROW LEVEL SECURITY");
    await run("recovery/undo_organizations.sql");
    const [left] = await database.admin(
      `SELECT to_regclass('forge.role_assignments') AS assignments,to_regclass('forge.organizations') AS organizations,
         (SELECT count(*)::int FROM pg_policies WHERE schemaname='forge') AS policies,
         (SELECT relrowsecurity FROM pg_class WHERE oid='forge.users'::regclass) AS wall,
         (SELECT count(*)::int FROM forge.users) AS users,
         (SELECT count(*)::int FROM forge.user_branches WHERE user_id='u_manager') AS manager`,
    );
    expect(left).toEqual({ assignments: null, organizations: null, policies: 0, wall: false, users: 8, manager: 2 });
    await run(tables);
    await run(backfill);
    for (const file of later) await run(file);
    expect((await assignments()).map((row) => row.line)).toEqual(expected);
  });
});
