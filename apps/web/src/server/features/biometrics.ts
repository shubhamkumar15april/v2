import { suspendedMemberIds, suspendedProblem, suspensionsReady } from "../services/suspensions";
import { branch, type Branch } from "./branches";
import { desk, management, owners } from "../domain/access";
import { branchLocalToUtc, formatBranchLocalDateTime, gymDay, parseDeviceLocalPunchAt } from "../domain/dates";
import { identify, type Context, type Route } from "../api/context";
import { choice, day, integer, json, jsonOrEmpty, limit, optional, queryKeys, string } from "../api/input";
import { branchClosedProblem } from "../api/closed-branch";
import { decodeKeysetCursor, finalizeKeysetPage, ilikePattern } from "../api/pagination";
import { conflict, forbidden, invalid, missing, Problem } from "../api/problem";
import { id } from "../platform/crypto";
import {
  decryptApiKey,
  encryptApiKey,
  idmsAddUser,
  idmsDeleteUser,
  idmsGetCommands,
  idmsGetDeviceList,
  idmsGetPunchData,
  idmsGetUserDetails,
  idmsPullLogs,
  idmsSyncTime,
  maskApiKey,
  normalizeIdmsBaseUrl,
  type IdmsConnectionConfig,
  type IdmsDeviceRecord,
} from "../platform/biometric-idms";
import { assertStrongConnectorSecret, redactUpstreamMessage } from "../platform/outbound-security";
import { classifyBiometricPunch } from "../platform/biometric-punches";
import { insert } from "../platform/postgres";
import { audit, type AuditActor } from "../services/audit";
import { throttle } from "./identity/credentials";
import { verifyOwnerStepUp } from "./identity/mfa";
import { member, memberAccess } from "./members";
import { reconcileMember } from "./memberships";

interface ConnectorRow {
  branch_id: string;
  provider: string;
  base_url: string;
  api_key_ciphertext: string;
  api_key_mask: string;
  allow_lan_http: boolean;
  enabled: boolean;
  last_tested_at: Date | null;
  last_error: string | null;
  version: number;
  updated_at: Date;
}

interface DeviceRow {
  id: string;
  vendorDeviceId: number | null;
  serialNumber: string;
  deviceName: string;
  deviceIp: string | null;
  status: string;
  userCount: number;
  faceCount: number;
  fingerCount: number;
  lastConnectedAt: string | null;
  lastLogAt: string | null;
  lastSyncedAt: Date;
  revokedAt: Date | null;
  version: number;
}

const DATETIME_LOCAL_SPACE = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(:\d{2})?$/;

async function loadActiveConnector(
  context: Context,
  branchId = identify(context).branchId,
): Promise<{ row: ConnectorRow; config: IdmsConnectionConfig }> {
  const row = await context.db.one<ConnectorRow>(
    `SELECT branch_id, provider, base_url, api_key_ciphertext, api_key_mask, allow_lan_http,
       enabled, last_tested_at, last_error, version, updated_at
     FROM forge.biometric_connectors WHERE branch_id=$1`,
    [branchId],
  );
  if (!row || !row.enabled) {
    throw new Problem(
      409,
      "biometric-not-configured",
      "Configure and enable the TimeWatch iDMS biometric connector in Settings -> Integrations first.",
    );
  }
  return {
    row,
    config: {
      baseUrl: row.base_url,
      apiKey: decryptApiKey(row.api_key_ciphertext, `biometric:${branchId}`),
      allowLanHttp: row.allow_lan_http,
    },
  };
}

async function listBranchDevices(context: Context, branchId: string): Promise<DeviceRow[]> {
  return context.db.rows<DeviceRow>(
    `SELECT id, vendor_device_id AS "vendorDeviceId", serial_number AS "serialNumber",
       device_name AS "deviceName", device_ip AS "deviceIp", status,
       user_count AS "userCount", face_count AS "faceCount", finger_count AS "fingerCount",
       last_connected_at AS "lastConnectedAt", last_log_at AS "lastLogAt",
       last_synced_at AS "lastSyncedAt", revoked_at AS "revokedAt", version
     FROM forge.biometric_devices WHERE branch_id=$1 ORDER BY device_name, serial_number`,
    [branchId],
  );
}

async function getBiometricState(context: Context) {
  queryKeys(context, []);
  const { branchId } = identify(context);
  const connector = await context.db.one<ConnectorRow>(
    `SELECT branch_id, provider, base_url, api_key_mask, allow_lan_http,
       enabled, last_tested_at, last_error, version, updated_at
     FROM forge.biometric_connectors WHERE branch_id=$1`,
    [branchId],
  );
  const devices = await listBranchDevices(context, branchId);
  return {
    connector: connector
      ? {
          provider: connector.provider,
          baseUrl: connector.base_url,
          apiKeyMask: connector.api_key_mask,
          allowLanHttp: connector.allow_lan_http,
          enabled: connector.enabled,
          lastTestedAt: connector.last_tested_at,
          lastError: connector.last_error,
          version: connector.version,
          updatedAt: connector.updated_at,
        }
      : null,
    devices,
  };
}

async function upsertBiometricConnector(context: Context) {
  const actor = identify(context);
  await throttle(context, "bio-connector-write", actor.branchId, 10, "global");
  const input = await json(context);
  const allowLanHttp = input.allowLanHttp === true;
  const enabled = input.enabled !== false;
  const baseUrl = normalizeIdmsBaseUrl(string(input.baseUrl, "baseUrl", 500), allowLanHttp);
  const rawApiKey = optional(input.apiKey, "apiKey", 300);

  const validatedApiKey = rawApiKey ? assertStrongConnectorSecret(rawApiKey, 12, "Biometric gateway API key") : null;
  // This connector opens doors: pointing it at another gateway needs the same Owner re-check as the payment one.
  await verifyOwnerStepUp(context, input, "biometric.connector.update");

  return context.db.transaction(async () => {
    const existing = await context.db.one<ConnectorRow>(
      "SELECT branch_id, api_key_ciphertext, api_key_mask, version FROM forge.biometric_connectors WHERE branch_id=$1 FOR UPDATE",
      [actor.branchId],
    );
    if (!existing && !validatedApiKey) {
      invalid("An API key secret is required when setting up the biometric gateway for the first time.");
    }
    const ciphertext = validatedApiKey
      ? encryptApiKey(validatedApiKey, `biometric:${actor.branchId}`)
      : existing!.api_key_ciphertext;
    const mask = validatedApiKey ? maskApiKey(validatedApiKey) : existing!.api_key_mask;
    const nextVersion = (existing?.version ?? 0) + 1;

    await context.db.rows(
      `INSERT INTO forge.biometric_connectors
         (branch_id, provider, base_url, api_key_ciphertext, api_key_mask, allow_lan_http, enabled,
          last_error, version, updated_by, updated_at, created_at)
       VALUES ($1, 'timewatch_idms', $2, $3, $4, $5, $6, NULL, $7, $8, now(), now())
       ON CONFLICT (branch_id) DO UPDATE SET
         base_url = excluded.base_url,
         api_key_ciphertext = excluded.api_key_ciphertext,
         api_key_mask = excluded.api_key_mask,
         allow_lan_http = excluded.allow_lan_http,
         enabled = excluded.enabled,
         -- A new address or key has not been tested yet.
         last_tested_at = CASE WHEN biometric_connectors.base_url = excluded.base_url
           AND biometric_connectors.api_key_ciphertext = excluded.api_key_ciphertext
           THEN biometric_connectors.last_tested_at END,
         last_error = NULL,
         version = biometric_connectors.version + 1,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`,
      [actor.branchId, baseUrl, ciphertext, mask, allowLanHttp, enabled, nextVersion, actor.userId],
    );
    await audit(context, "biometric.connector_updated", "branch", actor.branchId, {
      provider: "timewatch_idms",
      enabled,
      allowLanHttp,
      keyRotated: Boolean(rawApiKey),
    });

    const updated = await getBiometricState(context);
    return updated;
  });
}

interface DeviceUpsert {
  vendor: number | null;
  serial: string;
  name: string;
  ip: string | null;
  status: string;
  users: number;
  faces: number;
  fingers: number;
  connected: string | null;
  log: string | null;
}

/** One gateway device as the upsert columns, or null when it has no serial. */
function deviceUpsertRow(dev: IdmsDeviceRecord): DeviceUpsert | null {
  const serial = typeof dev.SerialNumber === "string" ? dev.SerialNumber.trim().slice(0, 128) : "";
  if (!serial) return null;
  return {
    vendor: typeof dev.DeviceID === "number" ? dev.DeviceID : null,
    serial,
    name: (typeof dev.DeviceName === "string" && dev.DeviceName.trim() ? dev.DeviceName.trim() : serial).slice(0, 200),
    ip: typeof dev.DeviceIP === "string" ? dev.DeviceIP.slice(0, 64) : null,
    status: typeof dev.Status === "string" ? dev.Status.slice(0, 32) : "Unknown",
    users: Number.isFinite(dev.UserCount) ? dev.UserCount : 0,
    faces: Number.isFinite(dev.FaceCount) ? dev.FaceCount : 0,
    fingers: Number.isFinite(dev.FingerCount) ? dev.FingerCount : 0,
    connected: typeof dev.LastConnected === "string" ? dev.LastConnected.slice(0, 64) : null,
    log: typeof dev.LastLog === "string" ? dev.LastLog.slice(0, 64) : null,
  };
}

async function syncDevices(context: Context) {
  const actor = identify(context);
  await throttle(context, "bio-devices-sync", actor.branchId, 10, "global");
  const { config } = await loadActiveConnector(context);
  const serialFilter = optional(context.query.get("serial"), "serial", 128);

  try {
    const { message, devices } = await idmsGetDeviceList(config, serialFilter);
    const now = new Date();
    // One statement for the whole gateway list (architecture review AR-04), as in .NET BiometricStore.UpsertDevicesAsync:
    // a repeated serial keeps its last entry, because one INSERT … ON CONFLICT cannot update the same row twice.
    const bySerial = new Map<string, DeviceUpsert>();
    for (const dev of devices) {
      const row = deviceUpsertRow(dev);
      if (!row) continue;
      bySerial.delete(row.serial);
      bySerial.set(row.serial, row);
    }
    const rows = [...bySerial.values()];
    await context.db.transaction(async () => {
      if (rows.length > 0) {
        await context.db.rows(
          `INSERT INTO forge.biometric_devices
             (id, branch_id, vendor_device_id, serial_number, device_name, device_ip, status,
              user_count, face_count, finger_count, last_connected_at, last_log_at, last_synced_at, version, created_at)
           SELECT k.id, $1, k.vendor, k.serial, k.name, k.ip, k.status, k.users, k.faces, k.fingers, k.connected, k.log, $13, 1, $13
           FROM unnest($2::text[], $3::int[], $4::text[], $5::text[], $6::text[], $7::text[], $8::int[], $9::int[], $10::int[], $11::text[], $12::text[])
             AS k(id, vendor, serial, name, ip, status, users, faces, fingers, connected, log)
           ON CONFLICT (branch_id, serial_number) DO UPDATE SET
             vendor_device_id = excluded.vendor_device_id,
             device_name = excluded.device_name,
             device_ip = excluded.device_ip,
             status = CASE WHEN biometric_devices.revoked_at IS NULL THEN excluded.status ELSE 'Revoked' END,
             user_count = excluded.user_count,
             face_count = excluded.face_count,
             finger_count = excluded.finger_count,
             last_connected_at = excluded.last_connected_at,
             last_log_at = excluded.last_log_at,
             last_synced_at = excluded.last_synced_at,
             version = biometric_devices.version + 1`,
          [
            actor.branchId,
            rows.map(() => id("bdev")),
            rows.map((r) => r.vendor),
            rows.map((r) => r.serial),
            rows.map((r) => r.name),
            rows.map((r) => r.ip),
            rows.map((r) => r.status),
            rows.map((r) => r.users),
            rows.map((r) => r.faces),
            rows.map((r) => r.fingers),
            rows.map((r) => r.connected),
            rows.map((r) => r.log),
            now,
          ],
        );
      }
      await context.db.rows(
        "UPDATE forge.biometric_connectors SET last_tested_at=$2, last_error=NULL WHERE branch_id=$1",
        [actor.branchId, now],
      );
      await audit(context, "biometric.devices_synced", "branch", actor.branchId, { count: devices.length });
    });

    return {
      message,
      syncedCount: devices.length,
      devices: await listBranchDevices(context, actor.branchId),
    };
  } catch (err) {
    const rawMsg = err instanceof Problem ? err.message : "Device sync failed.";
    const safeMsg = redactUpstreamMessage(rawMsg, [config.apiKey]);
    await context.db.rows(
      "UPDATE forge.biometric_connectors SET last_tested_at=now(), last_error=$2 WHERE branch_id=$1",
      [actor.branchId, safeMsg],
    );
    throw err;
  }
}

async function verifyBranchDevice(context: Context, serial: string) {
  const { branchId } = identify(context);
  const dev = await context.db.one<{ serial_number: string; revoked_at: Date | null }>(
    "SELECT serial_number, revoked_at FROM forge.biometric_devices WHERE branch_id=$1 AND serial_number=$2",
    [branchId, serial],
  );
  if (!dev) missing("Biometric device not found in this branch. Run Sync Devices first.");
  if (dev.revoked_at) invalid("Biometric device credential has been revoked.");
  return dev.serial_number;
}

/** POST /devices/{serial}/commands { command: "sync-time" | "pull-logs", fromDate?, toDate? }. */
async function deviceCommand(context: Context) {
  const input = await json(context);
  const command = choice(input.command, "command", ["sync-time", "pull-logs"] as const);
  return command === "sync-time" ? syncDeviceTime(context) : pullDeviceLogs(context, input);
}

/** PUT /devices/{serial}/status { status: "revoked" | "active", reason? } (owners). */
async function setDeviceStatus(context: Context) {
  const input = await json(context);
  const status = choice(input.status, "status", ["revoked", "active"] as const);
  return status === "revoked" ? revokeDevice(context, input) : reinstateDevice(context);
}

async function syncDeviceTime(context: Context) {
  const actor = identify(context);
  const serial = string(context.params.serial, "serial", 128);
  await verifyBranchDevice(context, serial);
  const { config } = await loadActiveConnector(context);
  const res = await idmsSyncTime(config, [serial]);
  await audit(context, "biometric.time_synced", "biometric_device", serial, { branchId: actor.branchId });
  return { serialNumber: serial, message: res.message };
}

async function pullDeviceLogs(context: Context, input: Record<string, unknown>) {
  const actor = identify(context);
  const serial = string(context.params.serial, "serial", 128);
  await verifyBranchDevice(context, serial);
  const fromDate = optional(input.fromDate, "fromDate", 32);
  const toDate = optional(input.toDate, "toDate", 32);
  if (fromDate && !DATETIME_LOCAL_SPACE.test(fromDate)) {
    invalid("fromDate must match 'YYYY-MM-DD HH:mm' or 'YYYY-MM-DD HH:mm:ss'.");
  }
  if (toDate && !DATETIME_LOCAL_SPACE.test(toDate)) {
    invalid("toDate must match 'YYYY-MM-DD HH:mm' or 'YYYY-MM-DD HH:mm:ss'.");
  }
  const { config } = await loadActiveConnector(context);
  const res = await idmsPullLogs(config, { deviceList: [serial], fromDate, toDate });
  await audit(context, "biometric.logs_pulled", "biometric_device", serial, {
    branchId: actor.branchId,
    hasRange: Boolean(fromDate || toDate),
  });
  return { serialNumber: serial, message: res.message };
}

async function getCommands(context: Context) {
  queryKeys(context, ["executed", "serial"]);
  const serial = optional(context.query.get("serial"), "serial", 128);
  if (serial) await verifyBranchDevice(context, serial);
  const executedParam = (context.query.get("executed") ?? "false").toLowerCase();
  if (executedParam !== "true" && executedParam !== "false") {
    invalid("executed must be 'true' or 'false'.");
  }
  const { config } = await loadActiveConnector(context);
  const res = await idmsGetCommands(config, {
    executed: executedParam === "true",
    transferToDevice: serial,
  });
  return { message: res.message, items: res.commands };
}

interface MappingRow {
  id: string;
  memberId: string;
  memberCode: string;
  memberName: string;
  memberStatus: string;
  accessStatus: string;
  deviceSerial: string;
  deviceName: string | null;
  deviceRevokedAt: Date | null;
  externalUserId: string;
  cardNumber: string | null;
  accessFrom: Date | null;
  accessTo: Date | null;
  syncStatus: string;
  lastSyncedAt: Date | null;
  lastError: string | null;
  updatedAt: Date;
}

async function computeMemberBiometricState(context: Context, branchId: string, timeZone: string, memberId: string) {
  const today = gymDay(timeZone);
  const suspended = (await suspensionsReady(context))
    ? `EXISTS (SELECT 1 FROM forge.member_suspensions sp
         WHERE sp.branch_id = $1 AND sp.member_id = m.id AND sp.lifted_at IS NULL)`
    : "false";
  const row = await context.db.one<{
    id: string;
    memberCode: string;
    firstName: string;
    lastName: string;
    status: string;
    accessStatus: string;
    suspended: boolean;
    startDate: string | null;
    endDate: string | null;
  }>(
    `SELECT m.id,
       m.member_code AS "memberCode",
       m.first_name AS "firstName",
       m.last_name AS "lastName",
       m.status,
       forge.member_access_status($1, m.id, $3) AS "accessStatus",
       ${suspended} AS suspended,
       ms.start_date::text AS "startDate",
       ms.end_date::text AS "endDate"
     FROM forge.members m
     LEFT JOIN LATERAL (
       SELECT start_date, end_date + g.days AS end_date
       FROM forge.memberships
       CROSS JOIN (SELECT greatest(coalesce((SELECT (st.value->>'graceDays')::int FROM forge.settings st WHERE st.branch_id = $1 AND st.key = 'policies'), 0), 0) AS days) g
       WHERE branch_id = $1 AND member_id = m.id AND status = 'active' AND start_date <= $3 AND end_date + g.days >= $3
       ORDER BY end_date DESC
       LIMIT 1
     ) ms ON true
     WHERE m.branch_id = $1 AND m.id = $2`,
    [branchId, memberId, today],
  );
  if (!row) missing("Member not found.");

  const eligible =
    row.status === "active" && row.accessStatus === "active" && !row.suspended && Boolean(row.startDate && row.endDate);
  const accessFromUtc = eligible && row.startDate ? branchLocalToUtc(timeZone, row.startDate, "00:00:00") : null;
  const accessToUtc = eligible && row.endDate ? branchLocalToUtc(timeZone, row.endDate, "23:59:59") : null;
  return {
    memberId: row.id,
    memberCode: row.memberCode,
    fullName: `${row.firstName} ${row.lastName}`.trim(),
    memberStatus: row.status,
    accessStatus: row.accessStatus,
    eligible,
    accessFromUtc,
    accessToUtc,
    accessFromLocal: accessFromUtc ? formatBranchLocalDateTime(timeZone, accessFromUtc) : undefined,
    accessToLocal: accessToUtc ? formatBranchLocalDateTime(timeZone, accessToUtc) : undefined,
  };
}

async function fetchMappingById(context: Context, branchId: string, mappingId: string): Promise<MappingRow> {
  const b = await branch(context);
  const today = gymDay(b.timeZone);
  const row = await context.db.one<MappingRow>(
    `SELECT mp.id,
       mp.member_id AS "memberId",
       m.member_code AS "memberCode",
       trim(m.first_name || ' ' || m.last_name) AS "memberName",
       m.status AS "memberStatus",
       forge.member_access_status($1, m.id, $3) AS "accessStatus",
       mp.device_serial AS "deviceSerial",
       d.device_name AS "deviceName",
       d.revoked_at AS "deviceRevokedAt",
       mp.external_user_id AS "externalUserId",
       mp.card_number AS "cardNumber",
       mp.access_from AS "accessFrom",
       mp.access_to AS "accessTo",
       mp.sync_status AS "syncStatus",
       mp.last_synced_at AS "lastSyncedAt",
       mp.last_error AS "lastError",
       mp.updated_at AS "updatedAt"
     FROM forge.biometric_member_mappings mp
     JOIN forge.members m ON m.id = mp.member_id
     LEFT JOIN forge.biometric_devices d ON d.branch_id = mp.branch_id AND d.serial_number = mp.device_serial
     WHERE mp.branch_id = $1 AND mp.id = $2`,
    [branchId, mappingId, today],
  );
  if (!row) missing("Biometric member mapping not found.");
  return row;
}

async function syncMappingAgainstIdms(
  context: Context,
  config: IdmsConnectionConfig,
  branchId: string,
  timeZone: string,
  mapping: { id: string; memberId: string; deviceSerial: string; externalUserId: string; cardNumber: string | null },
) {
  const state = await computeMemberBiometricState(context, branchId, timeZone, mapping.memberId);
  const now = new Date();
  try {
    if (state.eligible) {
      await idmsAddUser(config, {
        userId: mapping.externalUserId,
        name: state.fullName.slice(0, 64) || state.memberCode,
        deviceId: mapping.deviceSerial,
        accesstimeFrom: state.accessFromLocal,
        accesstimeTo: state.accessToLocal,
        card: mapping.cardNumber,
      });
      await context.db.rows(
        `UPDATE forge.biometric_member_mappings
         SET access_from=$2, access_to=$3, sync_status='synced', last_synced_at=$4, last_error=NULL, updated_at=$4
         WHERE id=$1`,
        [mapping.id, state.accessFromUtc, state.accessToUtc, now],
      );
    } else {
      await idmsDeleteUser(config, {
        userId: mapping.externalUserId,
        deviceId: mapping.deviceSerial,
      });
      await context.db.rows(
        `UPDATE forge.biometric_member_mappings
         SET access_from=NULL, access_to=NULL, sync_status='suspended', last_synced_at=$2, last_error=NULL, updated_at=$2
         WHERE id=$1`,
        [mapping.id, now],
      );
    }
    return { ok: true as const, eligible: state.eligible };
  } catch (err) {
    const rawErr = err instanceof Problem ? err.message : "Device sync failed.";
    const safeErr = redactUpstreamMessage(rawErr, [config.apiKey]);
    await context.db.rows(
      `UPDATE forge.biometric_member_mappings
       SET sync_status='failed', last_error=$2, updated_at=$3
       WHERE id=$1`,
      [mapping.id, safeErr, now],
    );
    return { ok: false as const, error: safeErr, problem: err };
  }
}

/**
 * Best-effort post-commit hook triggered by membership/privacy lifecycle transitions.
 * Never throws so core membership/billing requests succeed even when LAN hardware is offline.
 */
export async function syncMemberBiometricsBestEffort(context: Context, memberId: string): Promise<void> {
  try {
    const b = await branch(context);
    const connector = await context.db.one<ConnectorRow>(
      "SELECT base_url, api_key_ciphertext, allow_lan_http, enabled FROM forge.biometric_connectors WHERE branch_id=$1",
      [b.id],
    );
    if (!connector?.enabled) return;

    const mappings = await context.db.rows<{
      id: string;
      memberId: string;
      deviceSerial: string;
      externalUserId: string;
      cardNumber: string | null;
    }>(
      `SELECT mp.id, mp.member_id AS "memberId", mp.device_serial AS "deviceSerial",
         mp.external_user_id AS "externalUserId", mp.card_number AS "cardNumber"
       FROM forge.biometric_member_mappings mp
       JOIN forge.biometric_devices d ON d.branch_id = mp.branch_id AND d.serial_number = mp.device_serial
       WHERE mp.branch_id = $1 AND mp.member_id = $2 AND d.revoked_at IS NULL`,
      [b.id, memberId],
    );
    if (mappings.length === 0) return;

    const config: IdmsConnectionConfig = {
      baseUrl: connector.base_url,
      apiKey: decryptApiKey(connector.api_key_ciphertext, `biometric:${b.id}`),
      allowLanHttp: connector.allow_lan_http,
    };

    for (const mapping of mappings) {
      await syncMappingAgainstIdms(context, config, b.id, b.timeZone, mapping);
    }
  } catch {
    // Lifecycle sync is intentionally best-effort; failed syncs remain marked 'failed' for manual or cron retry.
  }
}

export async function deleteBiometricMappingsBestEffort(
  context: Context,
  mappings: Array<{ deviceSerial: string; externalUserId: string }>,
): Promise<void> {
  if (mappings.length === 0) return;
  try {
    const b = await branch(context);
    const connector = await context.db.one<ConnectorRow>(
      "SELECT base_url, api_key_ciphertext, allow_lan_http, enabled FROM forge.biometric_connectors WHERE branch_id=$1",
      [b.id],
    );
    if (!connector?.enabled) return;

    const config: IdmsConnectionConfig = {
      baseUrl: connector.base_url,
      apiKey: decryptApiKey(connector.api_key_ciphertext, `biometric:${b.id}`),
      allowLanHttp: connector.allow_lan_http,
    };

    for (const mapping of mappings) {
      await idmsDeleteUser(config, {
        userId: mapping.externalUserId,
        deviceId: mapping.deviceSerial,
      }).catch(() => undefined);
    }
  } catch {
    // Best-effort hardware cleanup must not fail verified deletion after DB commit.
  }
}

const mappingSyncStatuses = ["pending", "synced", "failed", "suspended", "revoked"] as const;

/** Latest change first, one signed keyset page at a time. */
async function listMemberMappings(context: Context) {
  queryKeys(context, ["serial", "memberId", "status", "q", "cursor", "limit"]);
  const b = await branch(context);
  const serial = optional(context.query.get("serial"), "serial", 128);
  const memberId = optional(context.query.get("memberId"), "memberId", 64);
  const rawStatus = context.query.get("status");
  const status = rawStatus ? choice(rawStatus, "status", mappingSyncStatuses) : null;
  const q = ilikePattern(context.query.get("q"));
  const pageSize = limit(context, 50);
  const filter = JSON.stringify(["biometric-mappings", serial, memberId, status, q]);
  const after = decodeKeysetCursor<{ updatedAt: string; id: string }>(context, filter);
  const today = gymDay(b.timeZone);
  // Sorted by milliseconds, the precision of the cursor: bulk updates give many rows the same microsecond timestamp.
  const rows = await context.db.rows<MappingRow>(
    `SELECT mp.id,
       mp.member_id AS "memberId",
       m.member_code AS "memberCode",
       trim(m.first_name || ' ' || m.last_name) AS "memberName",
       m.status AS "memberStatus",
       forge.member_access_status($1, m.id, $2) AS "accessStatus",
       mp.device_serial AS "deviceSerial",
       d.device_name AS "deviceName",
       d.revoked_at AS "deviceRevokedAt",
       mp.external_user_id AS "externalUserId",
       mp.card_number AS "cardNumber",
       mp.access_from AS "accessFrom",
       mp.access_to AS "accessTo",
       mp.sync_status AS "syncStatus",
       mp.last_synced_at AS "lastSyncedAt",
       mp.last_error AS "lastError",
       mp.updated_at AS "updatedAt"
     FROM forge.biometric_member_mappings mp
     JOIN forge.members m ON m.id = mp.member_id
     LEFT JOIN forge.biometric_devices d ON d.branch_id = mp.branch_id AND d.serial_number = mp.device_serial
     WHERE mp.branch_id = $1
       AND ($3::text IS NULL OR mp.device_serial = $3)
       AND ($4::text IS NULL OR mp.member_id = $4)
       AND ($5::text IS NULL OR mp.sync_status = $5)
       AND ($6::text IS NULL OR (m.first_name || ' ' || m.last_name || ' ' || m.member_code || ' ' || mp.external_user_id) ILIKE $6)
       AND ($7::timestamptz IS NULL OR date_trunc('milliseconds', mp.updated_at) < $7::timestamptz
         OR (date_trunc('milliseconds', mp.updated_at) = $7::timestamptz AND mp.id > $8::text))
     ORDER BY date_trunc('milliseconds', mp.updated_at) DESC, mp.id
     LIMIT $9`,
    [b.id, today, serial, memberId, status, q, after?.updatedAt ?? null, after?.id ?? null, pageSize + 1],
  );
  return finalizeKeysetPage(rows, pageSize, context, filter, (row) => ({
    updatedAt: row.updatedAt.toISOString(),
    id: row.id,
  }));
}

async function enrollMemberMapping(context: Context) {
  identify(context);
  const b = await branch(context);
  const input = await json(context);
  const memberId = string(input.memberId, "memberId", 64);
  const serial = string(input.serial, "serial", 128);
  const requestedUserId = optional(input.externalUserId, "externalUserId", 64);
  const cardNumber = optional(input.cardNumber, "cardNumber", 64);

  await verifyBranchDevice(context, serial);
  const { config } = await loadActiveConnector(context);
  const state = await computeMemberBiometricState(context, b.id, b.timeZone, memberId);
  if (state.memberStatus === "anonymized") {
    conflict("Anonymized members cannot be enrolled onto biometric hardware.");
  }
  const externalUserId = requestedUserId ?? state.memberCode;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(externalUserId)) {
    invalid("externalUserId may only contain letters, numbers, '-' or '_'.");
  }

  const now = new Date();
  const mappingId = await context.db.transaction(async () => {
    const conflictingUser = await context.db.one<{ member_id: string }>(
      `SELECT member_id FROM forge.biometric_member_mappings
       WHERE branch_id=$1 AND device_serial=$2 AND external_user_id=$3 AND member_id<>$4`,
      [b.id, serial, externalUserId, memberId],
    );
    if (conflictingUser) {
      conflict(`Device user ID "${externalUserId}" is already assigned to another member on ${serial}.`);
    }

    const row = await context.db.one<{ id: string }>(
      `INSERT INTO forge.biometric_member_mappings
         (id, branch_id, member_id, device_serial, external_user_id, card_number, sync_status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7, $7)
       ON CONFLICT (branch_id, member_id, device_serial) DO UPDATE SET
         external_user_id = excluded.external_user_id,
         card_number = excluded.card_number,
         sync_status = 'pending',
         last_error = NULL,
         updated_at = excluded.updated_at
       RETURNING id`,
      [id("bm"), b.id, memberId, serial, externalUserId, cardNumber, now],
    );
    await audit(context, "biometric.member_mapped", "biometric_member_mapping", row!.id, {
      memberId,
      serial,
      externalUserId,
    });
    return row!.id;
  });

  const syncOutcome = await syncMappingAgainstIdms(context, config, b.id, b.timeZone, {
    id: mappingId,
    memberId,
    deviceSerial: serial,
    externalUserId,
    cardNumber,
  });

  const saved = await fetchMappingById(context, b.id, mappingId);
  if (!syncOutcome.ok && syncOutcome.problem instanceof Problem) {
    throw syncOutcome.problem;
  }
  return {
    status: 201,
    location: `/api/v1/integrations/biometrics/mappings/${mappingId}`,
    body: { mapping: saved, synced: syncOutcome.ok, activeAccess: syncOutcome.ok ? syncOutcome.eligible : false },
  };
}

async function resyncMemberMapping(context: Context) {
  identify(context);
  const b = await branch(context);
  const mappingId = string(context.params.id, "id", 64);
  const mapping = await fetchMappingById(context, b.id, mappingId);
  if (mapping.deviceRevokedAt) {
    invalid("Biometric device credential has been revoked.");
  }
  const { config } = await loadActiveConnector(context);
  const outcome = await syncMappingAgainstIdms(context, config, b.id, b.timeZone, {
    id: mapping.id,
    memberId: mapping.memberId,
    deviceSerial: mapping.deviceSerial,
    externalUserId: mapping.externalUserId,
    cardNumber: mapping.cardNumber,
  });
  await audit(context, "biometric.member_resynced", "biometric_member_mapping", mapping.id, {
    memberId: mapping.memberId,
    serial: mapping.deviceSerial,
    ok: outcome.ok,
  });
  if (!outcome.ok && outcome.problem instanceof Problem) {
    throw outcome.problem;
  }
  return { mapping: await fetchMappingById(context, b.id, mapping.id) };
}

async function removeMemberMapping(context: Context) {
  queryKeys(context, ["force"]);
  const b = await branch(context);
  const mappingId = string(context.params.id, "id", 64);
  const force = context.query.get("force") === "true";
  const mapping = await fetchMappingById(context, b.id, mappingId);

  if (!force) {
    const connector = await context.db.one<ConnectorRow>(
      "SELECT base_url, api_key_ciphertext, allow_lan_http, enabled FROM forge.biometric_connectors WHERE branch_id=$1",
      [b.id],
    );
    if (connector?.enabled && !mapping.deviceRevokedAt) {
      await idmsDeleteUser(
        {
          baseUrl: connector.base_url,
          apiKey: decryptApiKey(connector.api_key_ciphertext, `biometric:${b.id}`),
          allowLanHttp: connector.allow_lan_http,
        },
        { userId: mapping.externalUserId, deviceId: mapping.deviceSerial },
      );
    }
  }

  // F-14: the delete and its audit row commit together (the gateway call above stays outside the transaction).
  await context.db.transaction(async () => {
    await context.db.rows("DELETE FROM forge.biometric_member_mappings WHERE id=$1 AND branch_id=$2", [
      mapping.id,
      b.id,
    ]);
    await audit(context, "biometric.member_removed", "biometric_member_mapping", mapping.id, {
      memberId: mapping.memberId,
      serial: mapping.deviceSerial,
      force,
    });
  });
  return { deleted: true, id: mapping.id };
}

async function lookupDeviceUsers(context: Context) {
  const actor = identify(context);
  const input = await json(context);
  const serial = optional(input.serial, "serial", 128);
  const externalUserId = optional(input.externalUserId, "externalUserId", 64);
  if (!serial && !externalUserId) {
    invalid("Provide either device serial or externalUserId to inspect TimeWatch device users.");
  }
  if (serial) await verifyBranchDevice(context, serial);
  const { config } = await loadActiveConnector(context);
  const res = await idmsGetUserDetails(config, { deviceId: serial, userId: externalUserId });
  await audit(context, "biometric.device_users_inspected", "branch", actor.branchId, {
    serial: serial ?? "all",
    count: res.users.length,
  });
  return {
    message: res.message,
    items: res.users.map((u) => ({
      RowID: u.RowID ?? null,
      Name: u.Name,
      UserID: u.UserID,
      DeviceID: u.DeviceID,
      AccesstimeFrom: u.AccesstimeFrom ?? null,
      AccesstimeTo: u.AccesstimeTo ?? null,
      UpdatedOn: u.UpdatedOn ?? null,
      hasFaceTemplate: Boolean(u.FaceTemplate && u.FaceTemplate.length > 0),
      faceTemplateBytes: u.FaceTemplate ? u.FaceTemplate.length : 0,
    })),
  };
}

async function listPunches(context: Context) {
  queryKeys(context, ["status", "serial", "cursor", "limit"]);
  const b = await branch(context);
  const status = optional(context.query.get("status"), "status", 32);
  const serial = optional(context.query.get("serial"), "serial", 128);
  const pageSize = limit(context, 100);
  const filter = JSON.stringify(["biometric-punches", status, serial]);
  const after = decodeKeysetCursor<{ punchAt: string; createdAt: string; id: string }>(context, filter);

  const rows = await context.db.rows<{
    id: string;
    deviceSerial: string;
    deviceName: string | null;
    externalUserId: string;
    punchTimeRaw: string;
    punchAt: Date;
    insertedOnRaw: string | null;
    inOutMode: string | null;
    verifyMode: string | null;
    memberId: string | null;
    memberCode: string | null;
    memberName: string | null;
    attendanceId: string | null;
    ingestStatus: string;
    reviewedBy: string | null;
    reviewedAt: Date | null;
    createdAt: Date;
  }>(
    `SELECT p.id,
       p.device_serial AS "deviceSerial",
       coalesce(d.device_name, p.device_name) AS "deviceName",
       p.external_user_id AS "externalUserId",
       p.punch_time_raw AS "punchTimeRaw",
       p.punch_at AS "punchAt",
       p.inserted_on_raw AS "insertedOnRaw",
       p.in_out_mode AS "inOutMode",
       p.verify_mode AS "verifyMode",
       p.member_id AS "memberId",
       m.member_code AS "memberCode",
       CASE WHEN m.id IS NOT NULL THEN trim(m.first_name || ' ' || m.last_name) ELSE NULL END AS "memberName",
       p.attendance_id AS "attendanceId",
       p.ingest_status AS "ingestStatus",
       p.reviewed_by AS "reviewedBy",
       p.reviewed_at AS "reviewedAt",
       p.created_at AS "createdAt"
     FROM forge.biometric_punch_events p
     LEFT JOIN forge.biometric_devices d ON d.branch_id = p.branch_id AND d.serial_number = p.device_serial
     LEFT JOIN forge.members m ON m.id = p.member_id AND m.branch_id = p.branch_id
     WHERE p.branch_id = $1
       AND ($2::text IS NULL OR $2 = 'all' OR ($2 = 'needs_review' AND p.ingest_status IN ('unmapped','clock_skew_review','rejected_policy','revoked_device')) OR p.ingest_status = $2)
       AND ($3::text IS NULL OR p.device_serial = $3)
       AND ($4::timestamptz IS NULL
         OR (date_trunc('milliseconds', p.punch_at), date_trunc('milliseconds', p.created_at), p.id) < ($4::timestamptz, $5::timestamptz, $6::text))
     ORDER BY date_trunc('milliseconds', p.punch_at) DESC, date_trunc('milliseconds', p.created_at) DESC, p.id DESC
     LIMIT $7`,
    [b.id, status, serial, after?.punchAt ?? null, after?.createdAt ?? null, after?.id ?? null, pageSize + 1],
  );
  return finalizeKeysetPage(rows, pageSize, context, filter, (row) => ({
    punchAt: row.punchAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    id: row.id,
  }));
}

async function ingestPunches(context: Context) {
  const actor = identify(context);
  const b = await branch(context);
  await throttle(context, "bio-punches-ingest", b.id, 10, "global");
  const input = await jsonOrEmpty(context);
  const today = gymDay(b.timeZone);
  const fromDate = input.fromDate ? day(input.fromDate, "fromDate") : today;
  const toDate = input.toDate ? day(input.toDate, "toDate") : today;
  if (toDate < fromDate) invalid("toDate cannot precede fromDate.");
  const serial = optional(input.serial, "serial", 128);
  const externalUserId = optional(input.externalUserId, "externalUserId", 64);
  const maxSkewMinutes = input.maxSkewMinutes == null ? 5 : integer(input.maxSkewMinutes, "maxSkewMinutes", 1, 1440);

  if (serial) await verifyBranchDevice(context, serial);
  return fetchPunches(
    context,
    b,
    { fromDate, toDate, serial, externalUserId, maxSkewMinutes },
    { actor, recordedBy: actor.userId, auditEmpty: true },
  );
}

interface PunchWindow {
  fromDate: string;
  toDate: string;
  serial?: string | null;
  externalUserId?: string | null;
  maxSkewMinutes: number;
}

/** The gateway and the user behind a punch, separated by a character neither can hold. */
const punchKey = (...parts: string[]) => parts.join("\u0000");

/**
 * Fetches and stores one branch's punches: the desk's button and the scheduled job (scheduled-jobs.ts) share it.
 * `auditEmpty: false` writes no audit row when nothing was new.
 */
export async function fetchPunches(
  context: Context,
  b: Pick<Branch, "id" | "timeZone">,
  { fromDate, toDate, serial, externalUserId, maxSkewMinutes }: PunchWindow,
  { actor, recordedBy, auditEmpty }: { actor: AuditActor; recordedBy: string; auditEmpty: boolean },
) {
  const { config } = await loadActiveConnector(context, b.id);
  const res = await idmsGetPunchData(config, {
    fromDate,
    toDate,
    deviceId: serial,
    userId: externalUserId,
  });

  const serverNow = new Date();
  const sortedPunches = [...res.punches].sort((left, right) => left.PunchTime.localeCompare(right.PunchTime));
  const usable = sortedPunches
    .map((raw) => ({
      raw,
      devSerial: String(raw.DeviceID ?? "")
        .trim()
        .slice(0, 128),
      extUser: String(raw.UserID ?? "")
        .trim()
        .slice(0, 128),
      rawTime: String(raw.PunchTime ?? "")
        .trim()
        .slice(0, 64),
    }))
    .filter((p) => p.devSerial && p.extUser && p.rawTime);

  // The gateway returns whole days, so a repeated fetch is mostly punches already stored: one indexed read drops them,
  // instead of a few statements for each. The unique index below still decides when two runs overlap.
  const stored = new Set(
    usable.length
      ? (
          await context.db.rows<{ s: string; u: string; t: string }>(
            `SELECT e.device_serial AS s, e.external_user_id AS u, e.punch_time_raw AS t
             FROM unnest($2::text[], $3::text[], $4::text[]) AS k(s, u, t)
             JOIN forge.biometric_punch_events e
               ON e.branch_id=$1 AND e.device_serial=k.s AND e.external_user_id=k.u AND e.punch_time_raw=k.t`,
            [b.id, usable.map((p) => p.devSerial), usable.map((p) => p.extUser), usable.map((p) => p.rawTime)],
          )
        ).map((row) => punchKey(row.s, row.u, row.t))
      : [],
  );
  const punches = usable.filter((p) => !stored.has(punchKey(p.devSerial, p.extUser, p.rawTime)));
  const counts = {
    fetched: sortedPunches.length,
    inserted: 0,
    replayedSkipped: usable.length - punches.length,
    admitted: 0,
    needsReview: 0,
    cooldownDuplicates: 0,
  };
  if (punches.length === 0 && !auditEmpty) return { message: res.message, fromDate, toDate, ...counts };

  const summary = await context.db.transaction(async () => {
    // One ingest per branch at a time, so two runs cannot both admit a member inside the duplicate window.
    await context.db.rows("SELECT pg_advisory_xact_lock(hashtextextended('bio-ingest:'||$1::text,0))", [b.id]);
    const policyRow = await context.db.one<{ cooldown: number | null }>(
      "SELECT (value->>'duplicateCheckInMinutes')::int AS cooldown FROM forge.settings WHERE branch_id=$1 AND key='policies'",
      [b.id],
    );
    const cooldownMinutes = Math.max(0, policyRow?.cooldown ?? 60);

    const deviceRows = await context.db.rows<{ serial_number: string; revoked_at: Date | null }>(
      "SELECT serial_number, revoked_at FROM forge.biometric_devices WHERE branch_id=$1",
      [b.id],
    );
    const revokedSet = new Set(deviceRows.filter((d) => Boolean(d.revoked_at)).map((d) => d.serial_number));

    // One query for every (device, user) pair in the batch instead of one per punch.
    const mappingKey = (serial: string, user: string) => punchKey(serial, user);
    const pairs = [...new Map(punches.map((p) => [mappingKey(p.devSerial, p.extUser), p])).values()];
    const mappingRows = pairs.length
      ? await context.db.rows<{ deviceSerial: string; externalUserId: string; memberId: string; memberStatus: string }>(
          `SELECT mp.device_serial AS "deviceSerial", mp.external_user_id AS "externalUserId",
                  mp.member_id AS "memberId", m.status AS "memberStatus"
           FROM unnest($2::text[], $3::text[]) AS k(device_serial, external_user_id)
           JOIN forge.biometric_member_mappings mp
             ON mp.branch_id = $1 AND mp.device_serial = k.device_serial AND mp.external_user_id = k.external_user_id
           JOIN forge.members m ON m.id = mp.member_id`,
          [b.id, pairs.map((p) => p.devSerial), pairs.map((p) => p.extUser)],
        )
      : [];
    const mappings = new Map(
      mappingRows.map((r) => [
        mappingKey(r.deviceSerial, r.externalUserId),
        { memberId: r.memberId, memberStatus: r.memberStatus },
      ]),
    );

    // reconcile_member is idempotent for a fixed day and neither it nor member_access_status reads
    // attendance or punch rows, so one reconcile per member and one access lookup per (member, day)
    // give the same answers as doing both for every punch. Sorted ids keep the row-lock order stable.
    const currentDay = gymDay(b.timeZone, serverNow);
    const mappedMemberIds = [...new Set([...mappings.values()].map((m) => m.memberId))].sort();
    // Desk check-in locks the member row; taking the same locks here keeps a desk check-in and an ingest from both
    // admitting one member inside the duplicate window.
    if (mappedMemberIds.length > 0)
      await context.db.rows(
        "SELECT id FROM forge.members WHERE branch_id=$1 AND id=ANY($2::text[]) ORDER BY id FOR UPDATE",
        [b.id, mappedMemberIds],
      );
    for (const memberId of mappedMemberIds) {
      await reconcileMember(context, b, memberId, currentDay);
    }
    const accessByMemberDay = new Map<string, string>();
    const suspended = await suspendedMemberIds(context, b.id, mappedMemberIds);

    for (const { raw, devSerial, extUser, rawTime } of punches) {
      const mapped = mappings.get(mappingKey(devSerial, extUser));

      let accessStatus = "inactive";
      let lastCheckInAt: Date | null = null;
      const parsedPunch = parseDeviceLocalPunchAt(b.timeZone, rawTime);
      if (mapped) {
        const punchDay = parsedPunch ? gymDay(b.timeZone, parsedPunch) : currentDay;
        const accessKey = `${mapped.memberId}|${punchDay}`;
        let cachedAccess = accessByMemberDay.get(accessKey);
        if (cachedAccess === undefined) {
          cachedAccess = await memberAccess(context, mapped.memberId, punchDay, b.id);
          accessByMemberDay.set(accessKey, cachedAccess);
        }
        accessStatus = suspended.has(mapped.memberId) ? "suspended" : cachedAccess;
        // Stays per punch: an admitted punch earlier in this batch is a prior check-in for the next one.
        const prior = await context.db.one<{ checked_in_at: Date }>(
          `SELECT checked_in_at FROM forge.attendance
           WHERE branch_id = $1 AND member_id = $2 AND checked_in_at <= $3
           ORDER BY checked_in_at DESC LIMIT 1`,
          [b.id, mapped.memberId, parsedPunch ?? serverNow],
        );
        lastCheckInAt = prior?.checked_in_at ?? null;
      }

      const decision = classifyBiometricPunch({
        branchTimeZone: b.timeZone,
        punchTimeRaw: rawTime,
        serverNow,
        maxFutureSkewMinutes: maxSkewMinutes,
        deviceRevoked: revokedSet.has(devSerial),
        mapping: mapped ? { ...mapped, accessStatus } : null,
        lastCheckInAt,
        cooldownMinutes,
      });

      const punchId = id("bp");
      const insertedEvent = await context.db.one<{ id: string }>(
        `INSERT INTO forge.biometric_punch_events
           (id, branch_id, device_serial, device_name, external_user_id, punch_time_raw, punch_at,
            inserted_on_raw, in_out_mode, verify_mode, member_id, ingest_status, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, now())
         ON CONFLICT (branch_id, device_serial, external_user_id, punch_time_raw) DO NOTHING
         RETURNING id`,
        [
          punchId,
          b.id,
          devSerial,
          raw.DeviceName ? String(raw.DeviceName).slice(0, 200) : null,
          extUser,
          rawTime,
          decision.punchAt,
          raw.InsertedOn ? String(raw.InsertedOn).slice(0, 64) : null,
          raw.InOutMode ? String(raw.InOutMode).slice(0, 32) : null,
          raw.VerifyMode ? String(raw.VerifyMode).slice(0, 64) : null,
          mapped?.memberId ?? null,
          decision.ingestStatus,
        ],
      );

      if (!insertedEvent) {
        counts.replayedSkipped += 1;
        continue;
      }
      counts.inserted += 1;

      if (decision.ingestStatus === "admitted" && mapped) {
        const attendanceId = id("att");
        await insert(context.db, "attendance", {
          id: attendanceId,
          branch_id: b.id,
          member_id: mapped.memberId,
          gym_day: decision.punchGymDay,
          checked_in_at: decision.punchAt,
          source: "biometric",
          override_reason: null,
          recorded_by: recordedBy,
          created_at: new Date(),
        });
        await context.db.rows("UPDATE forge.biometric_punch_events SET attendance_id=$2 WHERE id=$1", [
          punchId,
          attendanceId,
        ]);
        counts.admitted += 1;
      } else if (decision.ingestStatus === "cooldown_duplicate") {
        counts.cooldownDuplicates += 1;
      } else {
        counts.needsReview += 1;
      }
    }

    await audit(context, "biometric.punches_ingested", "branch", b.id, counts, actor);
    return counts;
  });

  return { message: res.message, fromDate, toDate, ...summary };
}

async function resolvePunch(context: Context) {
  const actor = identify(context);
  const b = await branch(context);
  const punchId = string(context.params.id, "id", 64);
  const input = await json(context);
  const action = choice(input.action, "action", ["assign_and_admit", "admit_override", "dismiss"]);
  if (action !== "dismiss" && actor.branchClosed) throw branchClosedProblem();
  const overrideReason = optional(input.reason, "reason", 300);
  const targetMemberId = optional(input.memberId, "memberId", 64);

  const result = await context.db.transaction(async () => {
    const punch = await context.db.one<{
      id: string;
      device_serial: string;
      external_user_id: string;
      punch_at: Date;
      member_id: string | null;
      ingest_status: string;
      attendance_id: string | null;
    }>(
      `SELECT id, device_serial, external_user_id, punch_at, member_id, ingest_status, attendance_id
       FROM forge.biometric_punch_events WHERE id=$1 AND branch_id=$2 FOR UPDATE`,
      [punchId, b.id],
    );
    if (!punch) missing("Biometric punch event not found.");
    if (["admitted", "resolved", "dismissed"].includes(punch.ingest_status) || punch.attendance_id) {
      conflict(`Punch event has already been handled (${punch.ingest_status}).`);
    }

    if (action === "dismiss") {
      await context.db.rows(
        "UPDATE forge.biometric_punch_events SET ingest_status='dismissed', reviewed_by=$2, reviewed_at=now() WHERE id=$1",
        [punch.id, actor.userId],
      );
      await audit(context, "biometric.punch_resolved", "biometric_punch_event", punch.id, { action: "dismiss" });
      return { id: punch.id, ingestStatus: "dismissed", attendanceId: null };
    }

    const resolvedMemberId = targetMemberId ?? punch.member_id;
    if (!resolvedMemberId) {
      invalid("Select a Forge member to admit this punch.");
    }
    const m = await member(context, resolvedMemberId, { lock: true });
    if (m.status === "anonymized") conflict("Anonymized members cannot check in.");
    if ((await suspendedMemberIds(context, b.id, [m.id])).size > 0) throw suspendedProblem();

    const today = gymDay(b.timeZone, punch.punch_at);
    await reconcileMember(context, b, m.id, today);
    const active = (await memberAccess(context, m.id, today)) === "active";

    if (action === "assign_and_admit" && !active) {
      conflict("Member has no active membership covering this punch date. Use Management Override with a reason.");
    }
    if (action === "admit_override") {
      if (!overrideReason || overrideReason.length < 3) {
        invalid("A documented reason is required for override admission.");
      }
      if (!active && actor.role !== "owner" && actor.role !== "manager") {
        forbidden("Only Owners or Managers may admit inactive/frozen biometric punches via override.");
      }
    }

    if (targetMemberId) {
      if (actor.role !== "owner" && actor.role !== "manager") {
        forbidden("Only Owners or Managers may create or overwrite biometric member mappings.");
      }
      // Re-pointing a device user to another member drops the previous member's door window: the mapping goes back
      // to 'pending' and is resynced for the new member after commit.
      await context.db.rows(
        `INSERT INTO forge.biometric_member_mappings AS mp
           (id, branch_id, member_id, device_serial, external_user_id, sync_status, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, 'pending', now(), now())
         ON CONFLICT (branch_id, device_serial, external_user_id) DO UPDATE SET
           member_id = excluded.member_id,
           sync_status = CASE WHEN mp.member_id = excluded.member_id THEN mp.sync_status ELSE 'pending' END,
           access_from = CASE WHEN mp.member_id = excluded.member_id THEN mp.access_from END,
           access_to = CASE WHEN mp.member_id = excluded.member_id THEN mp.access_to END,
           last_error = CASE WHEN mp.member_id = excluded.member_id THEN mp.last_error END,
           updated_at = now()`,
        [id("bm"), b.id, m.id, punch.device_serial, punch.external_user_id],
      );
    }

    const attendanceId = id("att");
    await insert(context.db, "attendance", {
      id: attendanceId,
      branch_id: b.id,
      member_id: m.id,
      gym_day: today,
      checked_in_at: punch.punch_at,
      source: "biometric",
      override_reason: action === "admit_override" ? overrideReason : "Manual biometric punch review",
      recorded_by: actor.userId,
      created_at: new Date(),
    });

    await context.db.rows(
      `UPDATE forge.biometric_punch_events
       SET member_id=$2, attendance_id=$3, ingest_status='resolved', reviewed_by=$4, reviewed_at=now()
       WHERE id=$1`,
      [punch.id, m.id, attendanceId, actor.userId],
    );
    await audit(context, "biometric.punch_resolved", "biometric_punch_event", punch.id, {
      action,
      memberId: m.id,
      attendanceId,
    });
    return { id: punch.id, ingestStatus: "resolved", memberId: m.id, attendanceId };
  });
  if (targetMemberId && "memberId" in result && result.memberId)
    await syncMemberBiometricsBestEffort(context, result.memberId);
  return result;
}

async function revokeDevice(context: Context, input: Record<string, unknown>) {
  const actor = identify(context);
  const b = await branch(context);
  const serial = string(context.params.serial, "serial", 128);
  const reason = optional(input.reason, "reason", 300) ?? "Owner revoked device credentials.";

  const updated = await context.db.transaction(async () => {
    const dev = await context.db.one<{ id: string; revoked_at: Date | null }>(
      "SELECT id, revoked_at FROM forge.biometric_devices WHERE branch_id=$1 AND serial_number=$2 FOR UPDATE",
      [b.id, serial],
    );
    if (!dev) missing("Biometric device not found.");
    await context.db.rows(
      "UPDATE forge.biometric_devices SET revoked_at=now(), status='Revoked', version=version+1 WHERE id=$1",
      [dev.id],
    );
    await context.db.rows(
      `UPDATE forge.biometric_member_mappings
       SET sync_status='revoked', last_error=$3, updated_at=now()
       WHERE branch_id=$1 AND device_serial=$2`,
      [b.id, serial, reason],
    );
    await audit(context, "biometric.device_revoked", "biometric_device", serial, {
      branchId: actor.branchId,
      reason,
    });
    return { serialNumber: serial, revoked: true };
  });
  return updated;
}

async function reinstateDevice(context: Context) {
  const actor = identify(context);
  const b = await branch(context);
  const serial = string(context.params.serial, "serial", 128);

  return context.db.transaction(async () => {
    const dev = await context.db.one<{ id: string }>(
      "SELECT id FROM forge.biometric_devices WHERE branch_id=$1 AND serial_number=$2 FOR UPDATE",
      [b.id, serial],
    );
    if (!dev) missing("Biometric device not found.");
    await context.db.rows(
      "UPDATE forge.biometric_devices SET revoked_at=NULL, status='Online', version=version+1 WHERE id=$1",
      [dev.id],
    );
    await context.db.rows(
      `UPDATE forge.biometric_member_mappings
       SET sync_status='pending', last_error=NULL, updated_at=now()
       WHERE branch_id=$1 AND device_serial=$2 AND sync_status='revoked'`,
      [b.id, serial],
    );
    await audit(context, "biometric.device_reinstated", "biometric_device", serial, { branchId: actor.branchId });
    return { serialNumber: serial, revoked: false };
  });
}

async function reconcileAllMappings(context: Context) {
  const actor = identify(context);
  const b = await branch(context);
  await throttle(context, "bio-reconcile-all", b.id, 10, "global");
  const { config } = await loadActiveConnector(context);
  const today = gymDay(b.timeZone);

  const mappings = await context.db.rows<{
    id: string;
    memberId: string;
    deviceSerial: string;
    externalUserId: string;
    cardNumber: string | null;
  }>(
    `SELECT mp.id, mp.member_id AS "memberId", mp.device_serial AS "deviceSerial",
       mp.external_user_id AS "externalUserId", mp.card_number AS "cardNumber"
     FROM forge.biometric_member_mappings mp
     JOIN forge.biometric_devices d ON d.branch_id = mp.branch_id AND d.serial_number = mp.device_serial
     WHERE mp.branch_id = $1 AND d.revoked_at IS NULL
     ORDER BY mp.updated_at ASC
     LIMIT 250`,
    [b.id],
  );

  let synced = 0;
  let failed = 0;
  for (const mp of mappings) {
    await reconcileMember(context, b, mp.memberId, today);
    const out = await syncMappingAgainstIdms(context, config, b.id, b.timeZone, mp);
    if (out.ok) synced += 1;
    else failed += 1;
  }

  await audit(context, "biometric.branch_reconciled", "branch", actor.branchId, {
    total: mappings.length,
    synced,
    failed,
  });
  return { total: mappings.length, synced, failed };
}

export const biometricRoutes: Route[] = [
  { method: "GET", path: "/integrations/biometrics", access: management, handler: getBiometricState },
  { method: "PUT", path: "/integrations/biometrics", access: owners, handler: upsertBiometricConnector },
  { method: "POST", path: "/integrations/biometrics/devices/sync", access: management, handler: syncDevices },
  {
    method: "POST",
    path: "/integrations/biometrics/devices/{serial}/commands",
    access: management,
    handler: deviceCommand,
  },
  { method: "PUT", path: "/integrations/biometrics/devices/{serial}/status", access: owners, handler: setDeviceStatus },
  { method: "POST", path: "/integrations/biometrics/reconcile-all", access: management, handler: reconcileAllMappings },
  { method: "GET", path: "/integrations/biometrics/commands", access: management, handler: getCommands },
  { method: "GET", path: "/integrations/biometrics/mappings", access: management, handler: listMemberMappings },
  { method: "POST", path: "/integrations/biometrics/mappings", access: management, handler: enrollMemberMapping },
  {
    method: "POST",
    path: "/integrations/biometrics/mappings/{id}/resync",
    access: management,
    handler: resyncMemberMapping,
  },
  {
    method: "DELETE",
    path: "/integrations/biometrics/mappings/{id}",
    access: management,
    handler: removeMemberMapping,
  },
  { method: "POST", path: "/integrations/biometrics/device-users", access: management, handler: lookupDeviceUsers },
  { method: "GET", path: "/integrations/biometrics/punches", access: desk, handler: listPunches },
  { method: "POST", path: "/integrations/biometrics/punches/ingest", access: management, handler: ingestPunches },
  { method: "POST", path: "/integrations/biometrics/punches/{id}/resolve", access: desk, handler: resolvePunch },
];
