import { branch } from "../services/branches";
import { management, owners } from "../domain/access";
import { gymDay } from "../domain/dates";
import { created, identify, type Context, type Route } from "../api/context";
import { choice, json, limit, optional, queryKeys, string } from "../api/input";
import { decodeKeysetCursor, finalizeKeysetPage, ilikePattern } from "../api/pagination";
import { conflict, invalid, missing, Problem } from "../domain/problem";
import { id } from "../platform/crypto";
import {
  decryptApiKey,
  encryptApiKey,
  idmsDeleteUser,
  idmsGetCommands,
  idmsGetDeviceList,
  idmsGetUserDetails,
  idmsPullLogs,
  idmsSyncTime,
  maskApiKey,
  normalizeIdmsBaseUrl,
  type IdmsDeviceRecord,
} from "../platform/biometric-idms";
import { assertStrongConnectorSecret, redactUpstreamMessage } from "../platform/outbound-security";
import { audit } from "../services/audit";
import {
  computeMemberBiometricState,
  loadActiveConnector,
  queueDoorRemovals,
  syncMappingAgainstIdms,
  verifyBranchDevice,
  type ConnectorRow,
} from "../services/door-access";
import { reconcileMember } from "../services/membership-lifecycle";
import { throttle } from "./identity/credentials";
import { verifyOwnerStepUp } from "./identity/mfa";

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

    // Enrolled here before under another number: that number must stop opening the door.
    const previous = await context.db.rows<{ deviceSerial: string; externalUserId: string }>(
      `SELECT device_serial AS "deviceSerial", external_user_id AS "externalUserId"
       FROM forge.biometric_member_mappings
       WHERE branch_id=$1 AND device_serial=$2 AND member_id=$3 AND external_user_id<>$4`,
      [b.id, serial, memberId, externalUserId],
    );
    await queueDoorRemovals(context, b.id, previous);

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
  return created(context, `/integrations/biometrics/mappings/${mappingId}`, {
    mapping: saved,
    synced: syncOutcome.ok,
    activeAccess: syncOutcome.ok ? syncOutcome.eligible : false,
  });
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

  let offDevice = false;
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
      offDevice = true;
    }
  }

  // F-14: the delete and its audit row commit together (the gateway call above stays outside the transaction).
  await context.db.transaction(async () => {
    // Forced, or no gateway to ask: the person is still on the device, so the job takes them off when it can.
    if (!offDevice) await queueDoorRemovals(context, b.id, [mapping]);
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
];
