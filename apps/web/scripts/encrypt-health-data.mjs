// Encrypts or re-keys health assessments (SecurityAudit S-02). Format: docs/architecture/security.md §6.
//
//   node apps/web/scripts/encrypt-health-data.mjs                  # dry run: counts rows that would change
//   node apps/web/scripts/encrypt-health-data.mjs --apply          # encrypts plaintext rows (written before S-02)
//   node apps/web/scripts/encrypt-health-data.mjs --rekey --apply  # also re-encrypts rows under any other key id
//                                                                #   with FORGE_HEALTH_KEY_ID (old keys must still
//                                                                #   be available to decrypt)
// Works in batches of 500 with one set-based UPDATE per batch. Needs FORGE_MIGRATION_DATABASE_URL (admin URI) and
// the FORGE_APP_SECRET / FORGE_HEALTH_KEY_ID / FORGE_HEALTH_KEYS the app uses. Must stay byte-compatible with
// apps/web/src/server/platform/health-crypto.ts.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const field = "frg_hd1";
const keyIdPattern = /^[a-zA-Z0-9_-]{1,32}$/;

function healthKey(keyId, env) {
  if (keyId === "app") {
    const secret = Buffer.from(env.FORGE_APP_SECRET ?? "", "base64url");
    if (secret.length !== 32) throw new Error("FORGE_APP_SECRET must contain 32 base64url-encoded random bytes");
    return Buffer.from(hkdfSync("sha256", secret, Buffer.alloc(0), "forge-health-data-v1", 32));
  }
  const ring = JSON.parse(env.FORGE_HEALTH_KEYS ?? "{}");
  const raw = Object.hasOwn(ring, keyId) ? ring[keyId] : undefined;
  if (!raw || Buffer.from(raw, "base64url").length !== 32)
    throw new Error(`Forge health-data key "${keyId}" is not available`);
  return Buffer.from(raw, "base64url");
}

const aad = (record) => Buffer.from(`forge-health:${record.branchId}:${record.memberId}:${record.assessmentId}`);

export function currentKeyId(env = process.env) {
  const keyId = env.FORGE_HEALTH_KEY_ID ?? "app";
  if (!keyIdPattern.test(keyId)) throw new Error("Invalid FORGE_HEALTH_KEY_ID");
  return keyId;
}

/** Same output format as sealHealth() in health-crypto.ts. */
export function sealHealthValue(measuresJson, notes, record, env = process.env) {
  const keyId = currentKeyId(env);
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", healthKey(keyId, env), nonce);
  cipher.setAAD(aad(record));
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify({ m: measuresJson, n: notes }), "utf8"),
    cipher.final(),
  ]);
  return JSON.stringify({
    [field]: `${keyId}.${Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString("base64url")}`,
  });
}

/** Decrypts a stored envelope value (the string inside {"frg_hd1": ...}); throws if it is not valid. */
export function openHealthValue(value, record, env = process.env) {
  const dot = value.indexOf(".");
  const keyId = value.slice(0, dot);
  if (dot < 1 || !keyIdPattern.test(keyId)) throw new Error("Malformed health-data envelope");
  const bytes = Buffer.from(value.slice(dot + 1), "base64url");
  const decipher = createDecipheriv("aes-256-gcm", healthKey(keyId, env), bytes.subarray(0, 12));
  decipher.setAAD(aad(record));
  decipher.setAuthTag(bytes.subarray(12, 28));
  const data = JSON.parse(decipher.update(bytes.subarray(28), undefined, "utf8") + decipher.final("utf8"));
  return { measuresJson: data.m, notes: data.n };
}

const isEnvelope = `(jsonb_typeof(measures)='object' AND measures ? '${field}'
  AND jsonb_typeof(measures->'${field}')='string' AND (SELECT count(*) FROM jsonb_object_keys(measures))=1)`;

async function main() {
  const config = fileURLToPath(new URL("../.env.local", import.meta.url));
  if (existsSync(config)) process.loadEnvFile(config);
  const url = process.env.FORGE_MIGRATION_DATABASE_URL;
  if (!url) throw new Error("Set FORGE_MIGRATION_DATABASE_URL to the Supabase session pooler or local admin URI.");
  const apply = process.argv.includes("--apply");
  const rekey = process.argv.includes("--rekey");
  const keyId = currentKeyId();
  healthKey(keyId, process.env); // fail fast on a missing current key
  const pending = rekey
    ? `(NOT ${isEnvelope} OR split_part(measures->>'${field}', '.', 1) <> $1)`
    : `(NOT ${isEnvelope} AND $1::text IS NOT NULL)`;
  const { Client } = await import("pg");
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    const {
      rows: [{ total }],
    } = await client.query(
      `SELECT count(*)::int AS total FROM forge.assessments WHERE deleted_at IS NULL AND ${pending}`,
      [keyId],
    );
    console.log(`${total} assessment(s) to ${rekey ? "encrypt or re-key" : "encrypt"} with key "${keyId}".`);
    if (!apply || total === 0) {
      if (!apply && total > 0) console.log("Dry run. Re-run with --apply.");
      return;
    }
    let done = 0;
    for (;;) {
      await client.query("BEGIN");
      const { rows } = await client.query(
        `
        SELECT id, branch_id, member_id, measures::text AS measures, notes, ${isEnvelope} AS sealed
        FROM forge.assessments WHERE deleted_at IS NULL AND ${pending}
        ORDER BY id LIMIT 500 FOR UPDATE SKIP LOCKED`,
        [keyId],
      );
      if (rows.length === 0) {
        await client.query("COMMIT");
        break;
      }
      const values = rows.map((row) => {
        const record = { branchId: row.branch_id, memberId: row.member_id, assessmentId: row.id };
        const plain = row.sealed
          ? openHealthValue(JSON.parse(row.measures)[field], record)
          : { measuresJson: row.measures, notes: row.notes };
        return sealHealthValue(plain.measuresJson, plain.notes, record);
      });
      await client.query(
        `
        UPDATE forge.assessments a SET measures=data.sealed::jsonb, notes=NULL
        FROM unnest($1::text[], $2::text[]) AS data(id, sealed) WHERE a.id=data.id`,
        [rows.map((row) => row.id), values],
      );
      await client.query("COMMIT");
      done += rows.length;
      console.log(`Processed ${done}/${total}.`);
    }
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
