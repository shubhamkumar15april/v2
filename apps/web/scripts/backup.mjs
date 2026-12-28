import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { appendFile, mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { Client } from "pg";

const config = fileURLToPath(new URL("../.env.local", import.meta.url));
if (existsSync(config)) process.loadEnvFile(config);
const [mode, archive, tombstonesFile] = process.argv.slice(2);
const magic = Buffer.from("FRGBKP01");
const nonceSize = 12;
const tagSize = 16;

function keyFor(id) {
  if (typeof id !== "string" || !/^[a-zA-Z0-9._-]{1,80}$/.test(id)) throw new Error("invalid_key_id");
  const keyring = JSON.parse(process.env.FORGE_BACKUP_KEYS ?? "{}");
  const raw = Object.hasOwn(keyring, id) ? keyring[id] : undefined;
  const key = typeof raw === "string" ? Buffer.from(raw, "base64url") : Buffer.alloc(0);
  if (key.length !== 32) throw new Error("missing_key");
  return key;
}

function databaseEnvironment(connectionString) {
  if (!connectionString) throw new Error("database_connection_required");
  const url = new URL(connectionString);
  const env = { ...process.env };
  Object.assign(env, {
    PGHOST: url.hostname,
    PGPORT: url.port || "5432",
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGSSLMODE: url.searchParams.get("sslmode") ?? "verify-full",
    PGCONNECT_TIMEOUT: "10",
  });
  return env;
}

async function run(command, args, env) {
  const executable = process.env.FORGE_PG_BIN
    ? join(process.env.FORGE_PG_BIN, command + (process.platform === "win32" ? ".exe" : ""))
    : command;
  await new Promise((resolve, reject) => {
    const child = spawn(executable, args, { env, stdio: ["ignore", "ignore", "ignore"], windowsHide: true });
    child.once("error", () => reject(new Error(`${command}_unavailable`)));
    child.once("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${command}_failed`))));
  });
}

async function checksum(path) {
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(path)) digest.update(chunk);
  return digest.digest("hex");
}

async function encrypt(input, output) {
  const keyId = process.env.FORGE_BACKUP_KEY_ID;
  const key = keyFor(keyId);
  const header = Buffer.from(
    JSON.stringify({
      KeyId: keyId,
      CreatedAtUtc: new Date().toISOString(),
      Sha256Hex: await checksum(input),
    }),
  );
  const size = Buffer.alloc(4);
  size.writeInt32BE(header.byteLength);
  const nonce = randomBytes(nonceSize);
  const prefix = Buffer.concat([magic, size, header, nonce]);
  const file = await open(output, "wx", 0o600);
  try {
    await file.writeFile(Buffer.concat([prefix, Buffer.alloc(tagSize)]));
    const cipher = createCipheriv("aes-256-gcm", key, nonce);
    cipher.setAAD(header);
    await pipeline(
      createReadStream(input),
      cipher,
      createWriteStream(output, { flags: "r+", start: prefix.length + tagSize }),
    );
    const tag = cipher.getAuthTag();
    await file.write(tag, 0, tag.length, prefix.length);
  } catch (error) {
    await file.close();
    await rm(output, { force: true });
    throw error;
  } finally {
    await file.close();
  }
}

async function decrypt(input, output) {
  const file = await open(input, "r");
  try {
    const prefix = Buffer.alloc(magic.length + 4);
    if (
      (await file.read(prefix, 0, prefix.length, 0)).bytesRead !== prefix.length ||
      !prefix.subarray(0, magic.length).equals(magic)
    ) {
      throw new Error("invalid_format");
    }
    const size = prefix.readInt32BE(magic.length);
    if (size < 1 || size > 4096) throw new Error("invalid_format");
    const buffer = Buffer.alloc(size + nonceSize + tagSize);
    if ((await file.read(buffer, 0, buffer.length, prefix.length)).bytesRead !== buffer.length)
      throw new Error("invalid_format");
    const header = buffer.subarray(0, size);
    const metadata = JSON.parse(header.toString("utf8"));
    const cipher = createDecipheriv("aes-256-gcm", keyFor(metadata.KeyId), buffer.subarray(size, size + nonceSize));
    cipher.setAAD(header);
    cipher.setAuthTag(buffer.subarray(size + nonceSize));
    const digest = createHash("sha256");
    const verify = new Transform({
      transform(chunk, _encoding, callback) {
        digest.update(chunk);
        callback(null, chunk);
      },
    });
    try {
      await pipeline(
        createReadStream(input, { start: prefix.length + buffer.length }),
        cipher,
        verify,
        createWriteStream(output, { flags: "wx", mode: 0o600 }),
      );
    } catch {
      throw new Error("wrong_key_or_corrupt");
    }
    if (digest.digest("hex") !== metadata.Sha256Hex) throw new Error("checksum_mismatch");
    return metadata;
  } finally {
    await file.close();
  }
}

async function saveSnapshot(path, tombstonesOnly) {
  const env = databaseEnvironment(process.env.FORGE_MIGRATION_DATABASE_URL);
  const args = ["--data-only", "--format=custom", "--no-owner", "--no-privileges", "--file", path];
  if (tombstonesOnly) args.push("--table=forge.privacy_action_tombstones");
  else {
    args.push("--table=forge.*", "--table=auth.users", "--table=auth.identities");
    for (const excluded of [
      "sessions",
      "setup_tokens",
      "auth_throttles",
      "mfa_challenges",
      "export_artifacts",
      "import_previews",
    ]) {
      args.push(`--exclude-table=forge.${excluded}`);
    }
  }
  await run("pg_dump", args, env);
}

async function restore(dump, work, manifests) {
  const target = process.env.FORGE_RESTORE_DATABASE_URL;
  const source = process.env.FORGE_MIGRATION_DATABASE_URL;
  if (!target || target === source) throw new Error("isolated_restore_database_required");
  if (source) {
    const endpoint = (value) => {
      const url = new URL(value);
      return [url.hostname, url.port || "5432", url.pathname, url.username.split(".").slice(1).join(".")].join("/");
    };
    if (endpoint(target) === endpoint(source)) throw new Error("isolated_restore_database_required");
  }
  const env = databaseEnvironment(target);
  const targetClient = new Client({ connectionString: target, connectionTimeoutMillis: 5000 });
  const after = join(work, "after.sql");
  const preflight = join(work, "preflight.sql");
  await targetClient.connect();
  try {
    const { rows } = await targetClient.query(
      "SELECT EXISTS (SELECT 1 FROM forge.branches LIMIT 1) OR EXISTS (SELECT 1 FROM auth.users LIMIT 1) AS populated",
    );
    if (rows[0].populated) throw new Error("restore_target_is_not_empty");
  } finally {
    await targetClient.end();
  }
  await writeFile(
    preflight,
    `LOCK TABLE forge.branches IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM forge.branches) OR EXISTS (SELECT 1 FROM auth.users)
THEN RAISE EXCEPTION 'restore target already populated'; END IF; END $$;
-- The updates create the shared member number counter; the backup brings its own.
DELETE FROM forge.member_sequences;
`,
    { mode: 0o600 },
  );
  const plainSql = join(work, "snapshot.sql");
  await run("pg_restore", ["--data-only", "--no-owner", "--no-privileges", "--file", plainSql, dump], env);
  if (manifests) {
    const tombstones = join(work, "tombstones.dump");
    await decrypt(manifests, tombstones);
    const tombstoneSql = join(work, "tombstones.sql");
    // Plain INSERT with ON CONFLICT is used for this append-only watermark merge.
    // Parse only the dump-provided rows through a temporary table populated by pg_restore.
    await run(
      "pg_restore",
      [
        "--data-only",
        "--table=privacy_action_tombstones",
        "--no-owner",
        "--no-privileges",
        "--file",
        tombstoneSql,
        tombstones,
      ],
      env,
    );
    const { readFile } = await import("node:fs/promises");
    const raw = await readFile(tombstoneSql, "utf8");
    const copy = raw.match(/^COPY forge\.privacy_action_tombstones \([^\r\n]+\) FROM stdin;\r?\n[\s\S]*?^\\\.\r?$/m);
    if (!copy) throw new Error("invalid_tombstone_snapshot");
    await writeFile(
      after,
      "CREATE TEMP TABLE forge_restore_tombstones (LIKE forge.privacy_action_tombstones INCLUDING DEFAULTS);\n",
      { mode: 0o600 },
    );
    await appendFile(
      after,
      copy[0].replace("COPY forge.privacy_action_tombstones", "COPY pg_temp.forge_restore_tombstones") + "\n",
    );
    await appendFile(
      after,
      `INSERT INTO forge.privacy_action_tombstones SELECT * FROM pg_temp.forge_restore_tombstones ON CONFLICT (id) DO NOTHING;\n`,
    );
  } else throw new Error("independent_tombstone_snapshot_required");
  const recovery = (name) => fileURLToPath(new URL(`../../../infra/supabase/recovery/${name}`, import.meta.url));
  await run(
    "psql",
    [
      "--no-psqlrc",
      "--no-password",
      "-v",
      "ON_ERROR_STOP=1",
      "--single-transaction",
      "-f",
      preflight,
      "-f",
      recovery("lift-record-links.sql"),
      "-f",
      plainSql,
      "-f",
      recovery("restore-record-links.sql"),
      "-f",
      after,
      "-f",
      recovery("replay-tombstones.sql"),
    ],
    env,
  );
}

if (!archive || !["create", "tombstones", "verify", "restore"].includes(mode)) {
  console.error("Usage: npm run backup -- create|tombstones|verify|restore <archive> [independent-tombstone-archive]");
  process.exitCode = 1;
} else {
  const work = await mkdtemp(join(tmpdir(), "forge-recovery-"));
  const dump = join(work, "backup.dump");
  try {
    if (mode === "create" || mode === "tombstones") {
      keyFor(process.env.FORGE_BACKUP_KEY_ID);
      await saveSnapshot(dump, mode === "tombstones");
      await encrypt(dump, archive);
      console.log("Encrypted Forge backup created.");
    } else {
      const header = await decrypt(archive, dump);
      if (mode === "restore") {
        await restore(dump, work, tombstonesFile);
        console.log("Backup restored into the isolated database and privacy actions replayed.");
      } else console.log(`Authenticated backup from ${header.CreatedAtUtc} verified.`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    console.error(
      "Forge backup or recovery failed.",
      /^[a-z_]+$/.test(message) ? message : "check_configuration_and_database",
    );
    process.exitCode = 1;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
