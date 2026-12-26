import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client } from "pg";

const config = fileURLToPath(new URL("../.env.local", import.meta.url));
if (existsSync(config)) process.loadEnvFile(config);

const url = process.env.FORGE_MIGRATION_DATABASE_URL;
if (!url) {
  console.error("Set FORGE_MIGRATION_DATABASE_URL to the Supabase session pooler or local admin URI.");
  process.exit(1);
}
if (new URL(url).port === "6543") {
  console.error("FORGE_MIGRATION_DATABASE_URL must not use the transaction pooler (port 6543). Use port 5432.");
  process.exit(1);
}

const configureRuntime = process.argv.includes("--configure-runtime");
const configureImport = process.argv.includes("--configure-import");
const runtimePassword = process.env.FORGE_RUNTIME_PASSWORD;
const importPassword = process.env.FORGE_IMPORT_ROLE_PASSWORD;
if (configureRuntime && (!runtimePassword || runtimePassword.length < 32)) {
  console.error("Set FORGE_RUNTIME_PASSWORD to a random password at least 32 characters long.");
  process.exit(1);
}
if (configureImport && (!importPassword || importPassword.length < 32)) {
  console.error("Set FORGE_IMPORT_ROLE_PASSWORD to a random password at least 32 characters long.");
  process.exit(1);
}
const client = new Client({ connectionString: url, connectionTimeoutMillis: 5000 });
let bootstrap;

try {
  await client.connect();
  await client.query("BEGIN");
  await client.query("SELECT pg_advisory_xact_lock(hashtext('forge-initial-setup'))");
  if (configureRuntime) {
    const { rows } = await client.query(
      "SELECT format('ALTER ROLE forge_runtime LOGIN PASSWORD %L', $1::text) AS ddl",
      [runtimePassword],
    );
    await client.query(rows[0].ddl);
  }
  if (configureImport) {
    const { rows } = await client.query(
      "SELECT format('ALTER ROLE forge_importer LOGIN PASSWORD %L', $1::text) AS ddl",
      [importPassword],
    );
    await client.query(rows[0].ddl);
  }
  const { rowCount } = await client.query("SELECT 1 FROM forge.branches LIMIT 1");
  if (!rowCount) {
    bootstrap = randomBytes(32).toString("base64url");
    await client.query("UPDATE forge.setup_tokens SET used_at=now() WHERE used_at IS NULL");
    await client.query(
      "INSERT INTO forge.setup_tokens (id,token_hash,created_at,expires_at) VALUES ($1,$2,now(),now()+interval '24 hours')",
      [`st_${randomUUID().replaceAll("-", "")}`, createHash("sha256").update(bootstrap).digest("hex")],
    );
  }
  await client.query("COMMIT");
  if (bootstrap) console.log(`[FORGE SETUP] Initial setupToken (valid 24h, single-use): ${bootstrap}`);
  else console.log("Forge already has a branch. No setup token was issued.");
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  console.error(
    "Forge setup failed. Verify the admin connection and apply the Supabase migrations first.",
    error?.code ?? "",
  );
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
