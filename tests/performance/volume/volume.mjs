// Builds the disposable volume database: 5 branches with 10,000 members and two years of history each.
//
//   node volume/volume.mjs seed       drop and recreate the database, apply the migrations, load the data
//   node volume/volume.mjs wall on|off row-level security on or off in that database (serve with FORGE_ROW_SECURITY=on)
//   node volume/volume.mjs sessions   open sessions for the load tests and write reports/volume-sessions.json
//   node volume/volume.mjs auth       serve the public key those sessions are signed with (Supabase Auth's part)
//   node volume/volume.mjs build      build the web app into its own folder (.next-volume)
//   node volume/volume.mjs serve      run that build on port 3100 against the volume database, with the key server
//
// build and serve set every variable the server reads, so nothing comes from apps/web/.env.local.
//
// FORGE_VOLUME_ADMIN_URL is the administrator's address of a PostgreSQL 17 server on this machine; any other host is
// refused. Sizes: FORGE_VOLUME_BRANCHES, _MEMBERS, _DAYS, _STAFF, _PORTAL. See README.md, "Volume data".
import { spawn } from "node:child_process";
import {
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  sign,
} from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
// The web app already depends on pg; the performance suite needs no copy of its own.
const { Client } = createRequire(path.join(root, "apps/web/package.json"))("pg");

const database = "forge_volume";
const url = new URL(
  process.env.FORGE_VOLUME_ADMIN_URL ?? "postgresql://postgres:local-volume@127.0.0.1:55432/postgres",
);
if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
  console.error(
    `Refused: ${url.hostname} is not this machine. The volume data is only for a disposable local database.`,
  );
  process.exit(2);
}
const size = (name, fallback) => {
  const value = Number(process.env[`FORGE_VOLUME_${name}`] ?? fallback);
  if (!Number.isSafeInteger(value) || value < 1 || value > 100_000) throw new Error(`Invalid FORGE_VOLUME_${name}`);
  return value;
};
const sizes = {
  branches: size("BRANCHES", 5),
  members: size("MEMBERS", 10_000),
  days: size("DAYS", 730),
  staff: size("STAFF", 20),
  portal: size("PORTAL", 1000),
};
const reports = path.join(here, "../reports");
const keyFile = path.join(reports, "volume-auth-key.pem");
const authPort = Number(process.env.FORGE_VOLUME_AUTH_PORT ?? 54999);

async function connect(name) {
  const target = new URL(url);
  target.pathname = `/${name}`;
  const client = new Client({ connectionString: target.href });
  await client.connect();
  return client;
}

async function seed() {
  const started = Date.now();
  const server = await connect("postgres");
  await server.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
  await server.query(`CREATE DATABASE ${database}`);
  await server.end();
  const db = await connect(database);
  const migrations = path.join(root, "infra/supabase/migrations");
  const preamble = path.join(
    root,
    "apps/api/src/BuildingBlocks/Forge.Infrastructure/Persistence/Baseline/000_vanilla_postgres_compat.sql",
  );
  const files = readdirSync(migrations)
    .filter((f) => f.endsWith(".sql") && !f.endsWith("_schedule_jobs.sql"))
    .sort();
  for (const file of [preamble, ...files.map((f) => path.join(migrations, f))]) {
    await db.query(readFileSync(file, "utf8"));
    await db.query("RESET ALL");
  }
  await db
    .query("CREATE EXTENSION IF NOT EXISTS pg_stat_statements")
    .catch(() => console.log("pg_stat_statements is not loaded on this server"));

  // Plain indexes are put back after the load, which is several times faster than keeping them up to date.
  const { rows: indexes } =
    await db.query(`SELECT i.indexname,i.indexdef FROM pg_indexes i JOIN pg_class c ON c.relname=i.indexname AND c.relnamespace='forge'::regnamespace
    WHERE i.schemaname='forge' AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid=c.oid)`);
  for (const { indexname } of indexes) await db.query(`DROP INDEX forge."${indexname}"`);
  const sql = readFileSync(path.join(here, "seed.sql"), "utf8").replace(/\{\{(\w+)\}\}/g, (_, name) =>
    String(sizes[name]),
  );
  await db.query(sql);
  // The accounts just loaded join the organization the way existing accounts do; the one Owner heads it.
  // That migration also stamps the schema version, so the newer one the database already has is put back.
  const { rows: stamped } = await db.query("SELECT obj_description('forge'::regnamespace,'pg_namespace') AS version");
  await db.query(readFileSync(path.join(migrations, "20261229091000_organization_backfill.sql"), "utf8"));
  if (stamped[0].version) await db.query(`COMMENT ON SCHEMA forge IS '${stamped[0].version.replaceAll("'", "''")}'`);
  await db.query("UPDATE forge.role_assignments SET role_key='org_head' WHERE role_key='owner'");
  await db.query("RESET ALL");
  console.log(`rows loaded in ${Math.round((Date.now() - started) / 1000)} s; building ${indexes.length} indexes`);
  await db.query("SET maintenance_work_mem='256MB'");
  for (const { indexdef } of indexes) await db.query(indexdef);
  await db.query("VACUUM (ANALYZE)");
  const { rows } = await db.query(
    `SELECT relname,n_live_tup::int AS n FROM pg_stat_user_tables WHERE schemaname='forge' AND n_live_tup>1000 ORDER BY 2 DESC`,
  );
  console.log(rows.map((r) => `${r.relname} ${r.n.toLocaleString("en")}`).join(", "));
  const total = await db.query("SELECT pg_size_pretty(pg_database_size(current_database())) AS s");
  console.log(`${total.rows[0].s} in ${Math.round((Date.now() - started) / 1000)} s`);
  await db.end();
}

async function wall() {
  const file = { on: "enable", off: "disable" }[process.argv[3]];
  if (!file) throw new Error("usage: node volume/volume.mjs wall on|off");
  const db = await connect(database);
  await db.query(readFileSync(path.join(root, `infra/supabase/pending/${file}_row_level_security.sql`), "utf8"));
  await db.end();
}

function authKey() {
  mkdirSync(reports, { recursive: true });
  if (!existsSync(keyFile)) {
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    writeFileSync(keyFile, privateKey.export({ type: "pkcs8", format: "pem" }));
  }
  return createPrivateKey(readFileSync(keyFile));
}
const base64 = (value) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");

/** The cookies a browser holds after signing in: Forge's session and CSRF token, and Supabase's signed access token. */
async function sessions() {
  const secret = serverEnvironment().FORGE_APP_SECRET;
  const key = authKey();
  const db = await connect(database);
  const { rows } = await db.query(`SELECT u.id,u.role,u.auth_user_id,u.email,u.member_id,ub.branch_id,
      row_number() OVER (PARTITION BY u.role,ub.branch_id ORDER BY u.id) AS n FROM forge.users u JOIN forge.user_branches ub ON ub.user_id=u.id`);
  const now = Math.floor(Date.now() / 1000);
  const out = rows.map((user) => {
    const raw = randomBytes(32).toString("base64url");
    const csrfRaw = randomBytes(32).toString("base64url");
    const authSession = randomUUID();
    const claims = {
      iss: `http://127.0.0.1:${authPort}/auth/v1`,
      aud: "authenticated",
      role: "authenticated",
      sub: user.auth_user_id,
      session_id: authSession,
      email: user.email,
      iat: now,
      exp: now + 43_200,
    };
    const signed = `${base64({ alg: "ES256", typ: "JWT", kid: "volume" })}.${base64(claims)}`;
    const token = `${signed}.${sign("sha256", Buffer.from(signed), { key, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
    const auth = {
      access_token: token,
      refresh_token: "volume",
      token_type: "bearer",
      expires_in: 43_200,
      expires_at: now + 43_200,
      user: { id: user.auth_user_id },
    };
    return {
      id: createHash("sha256").update(raw).digest("hex"),
      user,
      authSession,
      role: user.role,
      branchId: user.branch_id,
      memberId: user.member_id,
      csrf: createHmac("sha256", Buffer.from(secret, "base64url")).update(`csrf:${csrfRaw}`).digest("base64url"),
      cookies: { forge_session: raw, forge_csrf: csrfRaw, forge_auth: `base64-${base64(auth)}` },
    };
  });
  await db.query("DELETE FROM forge.sessions WHERE client_summary='volume'");
  await db.query(
    `INSERT INTO forge.sessions (id,user_id,created_at,last_seen_at,idle_expires_at,absolute_expires_at,client_summary,active_branch_id,auth_session_id)
    SELECT i,u,now(),now(),now()+interval '12 hours',now()+interval '12 hours','volume',b,a::uuid FROM unnest($1::text[],$2::text[],$3::text[],$4::text[]) x(i,u,b,a)`,
    [out.map((s) => s.id), out.map((s) => s.user.id), out.map((s) => s.branchId), out.map((s) => s.authSession)],
  );
  // What the load test acts on, per branch: active members in random order, a plan, and the next classes with their seats.
  const { rows: targets } = await db.query(`SELECT b.id AS "branchId",b.currency,
      (SELECT pv.id FROM forge.plan_versions pv JOIN forge.plans p ON p.id=pv.plan_id WHERE p.branch_id=b.id AND p.active ORDER BY pv.id LIMIT 1) AS "planVersionId",
      (SELECT array_agg(x.member_id) FROM (SELECT s.member_id FROM forge.memberships s WHERE s.branch_id=b.id AND s.status='active' AND s.end_date>current_date+7 ORDER BY md5(s.id) LIMIT 4000) x) AS members,
      (SELECT array_agg(x.id) FROM (SELECT c.id FROM forge.classes c WHERE c.branch_id=b.id AND c.status='scheduled' AND c.starts_at>now()+interval '1 day' ORDER BY c.starts_at LIMIT 40) x) AS classes
    FROM forge.branches b WHERE EXISTS (SELECT 1 FROM forge.members m WHERE m.branch_id=b.id) ORDER BY b.id`);
  writeFileSync(path.join(reports, "volume-targets.json"), JSON.stringify(targets));
  await db.end();
  writeFileSync(
    path.join(reports, "volume-sessions.json"),
    JSON.stringify(
      out.map(({ role, branchId, memberId, csrf, cookies }) => ({ role, branchId, memberId, csrf, cookies })),
    ),
  );
  console.log(`${out.length} sessions`);
}

function auth() {
  const jwk = { ...createPublicKey(authKey()).export({ format: "jwk" }), kid: "volume", alg: "ES256", use: "sig" };
  createServer((request, response) => {
    const found = request.url?.startsWith("/auth/v1/.well-known/jwks.json");
    response.writeHead(found ? 200 : 404, { "content-type": "application/json", "cache-control": "max-age=600" });
    response.end(JSON.stringify(found ? { keys: [jwk] } : { message: "Only the signing key is served here." }));
  }).listen(authPort, "127.0.0.1", () => console.log(`signing key on http://127.0.0.1:${authPort}`));
}

/** Every variable the server reads. An empty value still wins over .env files, which Next.js would load otherwise. */
function serverEnvironment() {
  const runtime = new URL(url);
  runtime.pathname = `/${database}`;
  runtime.searchParams.set("options", "-c role=forge_runtime");
  const unused = [
    "FORGE_ALLOWED_ORIGINS",
    "FORGE_ANALYTICS_ACCESS_CLIENT_ID",
    "FORGE_ANALYTICS_ACCESS_CLIENT_SECRET",
    "FORGE_ANALYTICS_INSIGHTS",
    "FORGE_ANALYTICS_TOKEN",
    "FORGE_ANALYTICS_URL",
    "FORGE_IMPORT_SECRET",
    "FORGE_NEXT_OUTPUT",
    "FORGE_RENDER_MODE",
    "NEXT_PUBLIC_FORGE_MODE",
  ];
  const key = Buffer.alloc(32, 7).toString("base64url");
  return {
    ...process.env,
    ...Object.fromEntries(unused.map((name) => [name, ""])),
    NODE_ENV: "production",
    // Next.js then applies no .env file at all.
    __NEXT_PROCESSED_ENV: "true",
    NEXT_TELEMETRY_DISABLED: "1",
    FORGE_NEXT_DIST_DIR: ".next-volume",
    FORGE_DATABASE_URL: runtime.href,
    FORGE_APP_SECRET: process.env.FORGE_APP_SECRET ?? key,
    FORGE_HEALTH_KEYS: JSON.stringify({ volume: key }),
    FORGE_HEALTH_KEY_ID: "volume",
    FORGE_MFA_KEYS: JSON.stringify({ volume: key }),
    FORGE_MFA_KEY_ID: "volume",
    FORGE_RATE_LIMITS: process.env.FORGE_RATE_LIMITS ?? "",
    FORGE_EMAIL_CODES: "",
    FORGE_PERMISSIONS: process.env.FORGE_PERMISSIONS ?? "",
    FORGE_ROW_SECURITY: process.env.FORGE_ROW_SECURITY ?? "",
    FORGE_TRUST_PROXY: "true",
    SUPABASE_URL: `http://127.0.0.1:${authPort}`,
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_volume",
    SUPABASE_SECRET_KEY: "sb_secret_volume",
  };
}
function next(...args) {
  const web = path.join(root, "apps/web");
  const child = spawn(process.execPath, [path.join(web, "node_modules/next/dist/bin/next"), ...args], {
    cwd: web,
    env: serverEnvironment(),
    stdio: "inherit",
  });
  child.on("exit", (code) => process.exit(code ?? 1));
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill());
}
function build() {
  // Next writes the build folder's name into these two tracked files; put them back as they were.
  const touched = ["next-env.d.ts", "tsconfig.json"]
    .map((name) => path.join(root, "apps/web", name))
    .map((file) => [file, readFileSync(file)]);
  process.on("exit", () => touched.forEach(([file, content]) => writeFileSync(file, content)));
  next("build", "--webpack");
}
function serve() {
  auth();
  next("start", "--hostname", "127.0.0.1", "--port", process.env.FORGE_VOLUME_PORT ?? "3100");
}

const command = { seed, wall, sessions, auth, build, serve }[process.argv[2]];
if (!command) {
  console.error("usage: node volume/volume.mjs seed|wall|sessions|auth|build|serve");
  process.exit(2);
}
await command();
