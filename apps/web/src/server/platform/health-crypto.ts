import "server-only";
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { secret } from "./crypto";

/**
 * Field encryption for health assessments (SecurityAudit S-02).
 *
 * The `forge.assessments.measures` jsonb column holds `{"frg_hd1":"<keyId>.<base64url(nonce|tag|ciphertext)>"}`.
 * The AES-256-GCM plaintext is JSON `{"m":<measures json text>,"n":<notes|null>}`; notes live inside the envelope and
 * the `notes` column stays NULL (ciphertext would not fit its 2000-character limit). The AAD binds the value to its
 * branch, member and assessment, so a ciphertext copied to another row fails to decrypt.
 *
 * Keys: id `app` is HKDF-SHA256(FORGE_APP_SECRET, info "forge-health-data-v1"), separate from the MFA and CSRF keys.
 * Rotation: put 32-byte base64url keys in FORGE_HEALTH_KEYS (`{"2027a":"..."}`) and select one with
 * FORGE_HEALTH_KEY_ID; old values keep decrypting with the key id they name. Rows written before encryption stay
 * readable as plaintext until `apps/web/scripts/encrypt-health-data.mjs --apply` re-writes them.
 * The same format is implemented in that script; any .NET port must match it byte for byte.
 */
export const healthEnvelopeField = "frg_hd1";
const keyIdPattern = /^[a-zA-Z0-9_-]{1,32}$/;

export interface HealthRecordKey {
  branchId: string;
  memberId: string;
  assessmentId: string;
}

export interface HealthPayload {
  measuresJson: string;
  notes: string | null;
}

function healthKey(keyId: string): Buffer {
  if (keyId === "app") {
    return Buffer.from(
      hkdfSync("sha256", Buffer.from(secret(), "base64url"), Buffer.alloc(0), "forge-health-data-v1", 32),
    );
  }
  const ring: Record<string, string> = JSON.parse(process.env.FORGE_HEALTH_KEYS ?? "{}");
  const raw = Object.hasOwn(ring, keyId) ? ring[keyId] : undefined;
  if (!raw || Buffer.from(raw, "base64url").length !== 32) throw new Error("Forge health-data key is not available");
  return Buffer.from(raw, "base64url");
}

function aad(record: HealthRecordKey): Buffer {
  return Buffer.from(`forge-health:${record.branchId}:${record.memberId}:${record.assessmentId}`);
}

/** Returns the jsonb text to store in `measures` (the notes column must then be NULL). */
export function sealHealth(payload: HealthPayload, record: HealthRecordKey): string {
  const keyId = process.env.FORGE_HEALTH_KEY_ID ?? "app";
  if (!keyIdPattern.test(keyId)) throw new Error("Invalid FORGE_HEALTH_KEY_ID");
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", healthKey(keyId), nonce);
  cipher.setAAD(aad(record));
  const plaintext = JSON.stringify({ m: payload.measuresJson, n: payload.notes });
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const value = `${keyId}.${Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString("base64url")}`;
  return JSON.stringify({ [healthEnvelopeField]: value });
}

/** Reads a stored row: decrypts an envelope, or returns legacy plaintext rows unchanged. */
export function openHealth(measuresText: string, notes: string | null, record: HealthRecordKey): HealthPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(measuresText);
  } catch {
    return { measuresJson: measuresText, notes };
  }
  const envelope =
    parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  const value = envelope && Object.keys(envelope).length === 1 ? envelope[healthEnvelopeField] : undefined;
  if (typeof value !== "string") return { measuresJson: measuresText, notes };
  try {
    return decrypt(value, record);
  } catch {
    // Before encryption, clients could store any JSON object, so a legacy plaintext row may look like an envelope.
    // Never fail the whole list for one row; report it without content so a missing rotated key is noticed.
    console.error("Forge health-data envelope could not be decrypted", { assessmentId: record.assessmentId });
    return { measuresJson: measuresText, notes };
  }
}

function decrypt(value: string, record: HealthRecordKey): HealthPayload {
  const dot = value.indexOf(".");
  const keyId = value.slice(0, dot);
  if (dot < 1 || !keyIdPattern.test(keyId)) throw new Error("Malformed health-data envelope");
  const bytes = Buffer.from(value.slice(dot + 1), "base64url");
  if (bytes.length < 28) throw new Error("Malformed health-data envelope");
  const decipher = createDecipheriv("aes-256-gcm", healthKey(keyId), bytes.subarray(0, 12));
  decipher.setAAD(aad(record));
  decipher.setAuthTag(bytes.subarray(12, 28));
  const plaintext = decipher.update(bytes.subarray(28), undefined, "utf8") + decipher.final("utf8");
  const data = JSON.parse(plaintext) as { m: unknown; n: unknown };
  if (typeof data.m !== "string" || (data.n !== null && typeof data.n !== "string")) {
    throw new Error("Malformed health-data payload");
  }
  return { measuresJson: data.m, notes: data.n };
}
