// Names the first Organization Head: one existing, active Owner account, chosen by whoever sets Forge up. Forge never
// chooses. Afterwards the role changes hands in Settings, Roles & Assignments.
//   npm run organization:head -- --email owner@example.com
//   npm run organization:head -- --check     fails when the organization has no Head yet
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";

const organization = "org_main";
export class NotNamed extends Error {}

const headSql = `SELECT 1 FROM forge.role_assignments ra JOIN forge.users u ON u.id=ra.user_id
  WHERE ra.organization_id=$1 AND ra.role_key='org_head' AND ra.revoked_at IS NULL AND u.status='active' LIMIT 1`;

/** Fails when nobody active heads the organization. */
export async function checkOrganizationHead(client) {
  const { rowCount } = await client.query(headSql, [organization]);
  if (!rowCount)
    throw new NotNamed(
      "No Organization Head is named yet. Run: npm run organization:head -- --email <an existing Owner's email>",
    );
}

/** Makes one existing Owner the first Organization Head. Changes nothing when it refuses. */
export async function nameOrganizationHead(client, email) {
  const wanted = String(email ?? "")
    .trim()
    .toLowerCase();
  if (!wanted)
    throw new NotNamed(
      "Say who the first Organization Head is: --email <an existing Owner's email>, or set FORGE_ORGANIZATION_HEAD. Nothing was changed.",
    );
  await client.query("BEGIN");
  try {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('forge-active-owners'))");
    if ((await client.query(headSql, [organization])).rowCount)
      throw new NotNamed(
        "This organization already has an Organization Head, who can hand the role over in Settings. Nothing was changed.",
      );
    const { rows } = await client.query(
      `SELECT ra.id,ra.user_id,(SELECT id FROM forge.branches WHERE organization_id=$1 ORDER BY is_default DESC,created_at,id LIMIT 1) AS branch
       FROM forge.role_assignments ra JOIN forge.users u ON u.id=ra.user_id
       WHERE ra.organization_id=$1 AND ra.role_key='owner' AND ra.branch_id IS NULL AND ra.revoked_at IS NULL
         AND u.status='active' AND lower(u.email)=$2 FOR UPDATE OF ra`,
      [organization, wanted],
    );
    if (rows.length !== 1)
      throw new NotNamed("That is not the email of an active Owner of the whole organization. Nothing was changed.");
    const [owner] = rows;
    await client.query("UPDATE forge.role_assignments SET role_key='org_head',version=version+1 WHERE id=$1", [
      owner.id,
    ]);
    await client.query(
      `INSERT INTO forge.audit_events (id,occurred_at,actor_user_id,actor_role,action,entity_type,entity_id,branch_id,metadata,request_id)
       VALUES ($1,now(),NULL,'system','role.assigned','user',$2,$3,$4,'organization-head')`,
      [
        `aud_${randomUUID().replaceAll("-", "")}`,
        owner.user_id,
        owner.branch,
        JSON.stringify({ targetUserId: owner.user_id, role: "org_head", branchId: null, first: true }),
      ],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

async function main() {
  const config = fileURLToPath(new URL("../.env.local", import.meta.url));
  if (existsSync(config)) process.loadEnvFile(config);
  const url = process.env.FORGE_MIGRATION_DATABASE_URL;
  if (!url) throw new NotNamed("Set FORGE_MIGRATION_DATABASE_URL to the Supabase session pooler or local admin URI.");
  if (new URL(url).port === "6543")
    throw new NotNamed("FORGE_MIGRATION_DATABASE_URL must not use the transaction pooler (port 6543). Use port 5432.");
  const at = process.argv.indexOf("--email");
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    if (process.argv.includes("--check")) {
      await checkOrganizationHead(client);
      console.log("The organization has an Organization Head.");
    } else {
      await nameOrganizationHead(client, at > 0 ? process.argv[at + 1] : process.env.FORGE_ORGANIZATION_HEAD);
      console.log("The Organization Head is named.");
    }
  } finally {
    await client.end().catch(() => {});
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch((error) => {
    console.error(
      error instanceof NotNamed
        ? error.message
        : `The Organization Head was not named: check the admin connection and apply the migrations first. ${error?.code ?? ""}`,
    );
    process.exitCode = 1;
  });
