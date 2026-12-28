// pg_stat_statements of the volume database: reset it, and print the most expensive statements.
import { createRequire } from "node:module";
const { Client } = createRequire(new URL("../../../apps/web/package.json", import.meta.url))("pg");
async function query(sql) {
  const url = new URL(process.env.FORGE_VOLUME_ADMIN_URL);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) throw new Error("Refused: not a local database");
  url.pathname = "/forge_volume";
  const db = new Client({ connectionString: url.href });
  await db.connect();
  const { rows } = await db.query(sql);
  await db.end();
  return rows;
}
export const reset = () => query("SELECT pg_stat_statements_reset()");
export async function top(limit) {
  const rows =
    await query(`SELECT calls::int,round(mean_exec_time::numeric,1) AS mean,round(max_exec_time::numeric,1) AS max,((shared_blks_hit+shared_blks_read)/calls)::int AS blocks,(rows/calls)::int AS rows,
    left(regexp_replace(query,'\\s+',' ','g'),${Number(process.env.WIDTH ?? 260)}) AS q FROM pg_stat_statements WHERE query NOT ILIKE '%pg_stat%' ORDER BY mean_exec_time DESC LIMIT ${Number(limit)}`);
  console.log("\ncalls  mean ms  max ms  8KB blocks  rows  statement");
  for (const r of rows) console.log([r.calls, r.mean, r.max, r.blocks, r.rows, r.q].join("  "));
}

const tables = {
  mem: "members",
  ms: "memberships",
  inv: "invoices",
  pay: "payments",
  att: "attendance",
  cls: "classes",
  bkg: "bookings",
  tr: "trainers",
  pl: "plans",
  ld: "leads",
  exp: "expenses",
  itm: "inventory_items",
  cmp: "complaints",
  ast: "assets",
  mt: "maintenance_tasks",
  sh: "staff_shifts",
  ann: "announcements",
  asm: "assessments",
  wp: "workout_plans",
  map: "biometric_member_mappings",
  pun: "biometric_punch_events",
  rem: "reminder_jobs",
  aud: "audit_events",
  me: "membership_events",
  rfu: "renewal_follow_ups",
  dev: "biometric_devices",
};
/** The record ids in the answers that belong to a branch other than the one the caller works in. */
export async function foreignIds(results, branchId) {
  const found = new Map();
  for (const { url, role, body } of results)
    for (const [id, prefix] of body.toString("utf8").matchAll(/\b([a-z]+)_[0-9a-f]{32}\b/g))
      if (tables[prefix]) (found.get(prefix) ?? found.set(prefix, new Map()).get(prefix)).set(id, `${role} ${url}`);
  let checked = 0;
  const foreign = [];
  for (const [prefix, ids] of found) {
    checked += ids.size;
    const list = [...ids.keys()].map((id) => `'${id}'`).join(",");
    for (const { id } of await query(
      `SELECT id FROM forge.${tables[prefix]} WHERE id IN (${list}) AND branch_id<>'${branchId}'`,
    ))
      foreign.push(`${id} in ${ids.get(id)}`);
  }
  return { checked, foreign };
}
