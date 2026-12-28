// Who may open the door. Forge's own records decide; the devices only hold a copy of the answer. A save is answered
// first and updates the copy right after (after-response.ts). When it cannot (gateway offline, request cut short, a change that starts on a later day), the
// five-minute job (features/scheduled-jobs.ts) finds the difference and finishes it, so a copy is never wrong for long.
// Mirrored by MemberBiometricSync and DoorAccessTask in .NET.
import { identify, type Context } from "../api/context";
import { branchLocalToUtc, formatBranchLocalDateTime, gymDay } from "../domain/dates";
import type { Branch } from "../domain/access";
import { invalid, missing, Problem } from "../domain/problem";
import { decryptApiKey, idmsAddUser, idmsDeleteUser, type IdmsConnectionConfig } from "../platform/biometric-idms";
import { redactUpstreamMessage } from "../platform/outbound-security";
import { afterResponse } from "./after-response";
import { branch } from "./branches";
import { suspensionsReady } from "./suspensions";
import { tableReady } from "./table-ready";

/** The longest one save's door work takes. What is left is the job's. */
const DOOR_WORK_MS = 4000;
/** Below this there is no point in starting another call. */
const LEAST_WAIT_MS = 500;
/** One run's share per branch; the rest waits for the next run. */
const RUN_LIMIT = 100;

export interface ConnectorRow {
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

/** One person on one device. */
export interface DoorUser {
  deviceSerial: string;
  externalUserId: string;
}

interface DoorMapping extends DoorUser {
  id: string;
  memberId: string;
  cardNumber: string | null;
}

const mappingFields = `mp.id, mp.member_id AS "memberId", mp.device_serial AS "deviceSerial",
  mp.external_user_id AS "externalUserId", mp.card_number AS "cardNumber"`;

export async function loadActiveConnector(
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

export async function verifyBranchDevice(context: Context, serial: string) {
  const { branchId } = identify(context);
  const dev = await context.db.one<{ serial_number: string; revoked_at: Date | null }>(
    "SELECT serial_number, revoked_at FROM forge.biometric_devices WHERE branch_id=$1 AND serial_number=$2",
    [branchId, serial],
  );
  if (!dev) missing("Biometric device not found in this branch. Run Sync Devices first.");
  if (dev.revoked_at) invalid("Biometric device credential has been revoked.");
  return dev.serial_number;
}

/** Whether the door should open for a member today, and for which dates. */
export async function computeMemberBiometricState(
  context: Context,
  branchId: string,
  timeZone: string,
  memberId: string,
) {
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

type DoorState = Awaited<ReturnType<typeof computeMemberBiometricState>>;

/** Puts one person's dates on one device, or takes them off it, and records how that went. */
export async function syncMappingAgainstIdms(
  context: Context,
  config: IdmsConnectionConfig,
  branchId: string,
  timeZone: string,
  mapping: DoorMapping,
  known?: DoorState,
) {
  const state = known ?? (await computeMemberBiometricState(context, branchId, timeZone, mapping.memberId));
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

/** The branch's gateway, or null while it has none or it is switched off. */
async function enabledGateway(context: Context, branchId: string): Promise<IdmsConnectionConfig | null> {
  const connector = await context.db.one<ConnectorRow>(
    "SELECT base_url, api_key_ciphertext, allow_lan_http, enabled FROM forge.biometric_connectors WHERE branch_id=$1",
    [branchId],
  );
  if (!connector?.enabled) return null;
  return {
    baseUrl: connector.base_url,
    apiKey: decryptApiKey(connector.api_key_ciphertext, `biometric:${branchId}`),
    allowLanHttp: connector.allow_lan_http,
  };
}

/**
 * Brings a member's door access up to date after a save has committed and been answered. Never throws: a device that
 * does not answer within DOOR_WORK_MS is left marked for the five-minute job.
 */
export function syncMemberDoorAccess(context: Context, memberId: string): Promise<void> {
  return afterResponse(context, (later) => updateMemberDoors(later, memberId));
}

async function updateMemberDoors(context: Context, memberId: string): Promise<void> {
  try {
    const b = await branch(context);
    const config = await enabledGateway(context, b.id);
    if (!config) return;
    const mappings = await context.db.rows<DoorMapping>(
      `SELECT ${mappingFields}
       FROM forge.biometric_member_mappings mp
       JOIN forge.biometric_devices d ON d.branch_id = mp.branch_id AND d.serial_number = mp.device_serial
       WHERE mp.branch_id = $1 AND mp.member_id = $2 AND d.revoked_at IS NULL`,
      [b.id, memberId],
    );
    if (mappings.length === 0) return;

    const state = await computeMemberBiometricState(context, b.id, b.timeZone, memberId);
    const deadline = Date.now() + DOOR_WORK_MS;
    for (const [index, mapping] of mappings.entries()) {
      const timeoutMs = deadline - Date.now();
      if (timeoutMs < LEAST_WAIT_MS) {
        await context.db.rows(
          "UPDATE forge.biometric_member_mappings SET sync_status='pending', updated_at=now() WHERE id=ANY($1::text[])",
          [mappings.slice(index).map((left) => left.id)],
        );
        return;
      }
      await syncMappingAgainstIdms(context, { ...config, timeoutMs }, b.id, b.timeZone, mapping, state);
    }
  } catch {
    // The save itself is done. catchUpDoors() compares the records with the devices, so nothing here is lost.
  }
}

/** False until 20261227090000_door_user_removals.sql is applied. */
const removalsReady = (context: Pick<Context, "db">) => tableReady(context, "forge.biometric_user_removals");

/** Inside the transaction that forgets where these people are enrolled: writes down that they must come off the door. */
export async function queueDoorRemovals(context: Context, branchId: string, users: readonly DoorUser[]): Promise<void> {
  if (users.length === 0 || !(await removalsReady(context))) return;
  await context.db.rows(
    `INSERT INTO forge.biometric_user_removals (branch_id, device_serial, external_user_id, next_attempt_at, created_at)
     SELECT $1, u.device_serial, u.external_user_id, now(), now()
     FROM unnest($2::text[], $3::text[]) AS u(device_serial, external_user_id)
     ON CONFLICT (branch_id, device_serial, external_user_id) DO UPDATE SET next_attempt_at = excluded.next_attempt_at`,
    [branchId, users.map((user) => user.deviceSerial), users.map((user) => user.externalUserId)],
  );
}

/** Takes one person off one device and crosses that off the list. An unreachable gateway is thrown, to stop the run. */
async function removeDoorUser(context: Context, config: IdmsConnectionConfig, branchId: string, user: DoorUser) {
  const row = [branchId, user.deviceSerial, user.externalUserId];
  try {
    await idmsDeleteUser(config, { userId: user.externalUserId, deviceId: user.deviceSerial });
  } catch (error) {
    const reason = error instanceof Problem ? error.message : "Device sync failed.";
    // Waits longer after each refusal, up to a day.
    if (await removalsReady(context))
      await context.db.rows(
        `UPDATE forge.biometric_user_removals SET attempts = attempts + 1, last_error = $4,
           next_attempt_at = now() + least(attempts * attempts, 288) * interval '5 minutes'
         WHERE branch_id=$1 AND device_serial=$2 AND external_user_id=$3`,
        [...row, redactUpstreamMessage(reason, [config.apiKey])],
      );
    if (unreachable(error)) throw error;
    return false;
  }
  if (await removalsReady(context))
    await context.db.rows(
      "DELETE FROM forge.biometric_user_removals WHERE branch_id=$1 AND device_serial=$2 AND external_user_id=$3",
      row,
    );
  return true;
}

const unreachable = (error: unknown) => error instanceof Problem && error.code === "biometric-gateway-unreachable";

/** After the answer: tries the removals once. What does not work stays on the list for the five-minute job. */
export async function removeDoorUsers(context: Context, users: readonly DoorUser[]): Promise<void> {
  if (users.length > 0) await afterResponse(context, (later) => tryRemovals(later, users));
}

async function tryRemovals(context: Context, users: readonly DoorUser[]): Promise<void> {
  try {
    const { branchId } = identify(context);
    const config = await enabledGateway(context, branchId);
    if (!config) return;
    const deadline = Date.now() + DOOR_WORK_MS;
    for (const user of users) {
      const timeoutMs = deadline - Date.now();
      if (timeoutMs < LEAST_WAIT_MS) return;
      await removeDoorUser(context, { ...config, timeoutMs }, branchId, user);
    }
  } catch {
    // Kept on the list; a verified deletion must not fail after its commit.
  }
}

/** Whether a branch has door work waiting, for the job's one read over forge.branches b. */
export async function doorWorkDue(context: Pick<Context, "db">): Promise<string> {
  const removals = (await removalsReady(context))
    ? `OR EXISTS (SELECT 1 FROM forge.biometric_user_removals r WHERE r.branch_id=b.id AND r.next_attempt_at <= now())`
    : "";
  return `(EXISTS (SELECT 1 FROM forge.biometric_connectors c WHERE c.branch_id=b.id AND c.enabled)
    AND (EXISTS (SELECT 1 FROM forge.biometric_member_mappings mp WHERE mp.branch_id=b.id AND ${UNFINISHED}) ${removals}))`;
}

/** Marked by a save that could not finish. A moment's wait leaves alone the save that is still busy with it. */
const UNFINISHED = `(mp.sync_status='pending' AND mp.updated_at < now() - interval '1 minute'
  OR mp.sync_status='failed' AND mp.updated_at < now() - interval '10 minutes')`;

/**
 * Finishes the door work of one branch. `compare` also looks for devices that no longer match the records although
 * nobody marked them: a freeze, cancellation or renewal that started today, or a request that died after its commit. A
 * membership that simply ran out needs no call, since the device has its last day (and keeps the fingerprint for when
 * the member renews). Returns how many devices were corrected.
 */
export async function catchUpDoors(
  context: Context,
  b: Pick<Branch, "id" | "timeZone">,
  { compare }: { compare: boolean },
): Promise<number> {
  const config = await enabledGateway(context, b.id);
  if (!config) return 0;
  let corrected = 0;

  if (await removalsReady(context)) {
    // The device user belongs to somebody again: the mapping decides from now on.
    await context.db.rows(
      `DELETE FROM forge.biometric_user_removals r USING forge.biometric_member_mappings mp
       WHERE r.branch_id=$1 AND mp.branch_id=r.branch_id AND mp.device_serial=r.device_serial
         AND mp.external_user_id=r.external_user_id`,
      [b.id],
    );
    const waiting = await context.db.rows<DoorUser>(
      `SELECT r.device_serial AS "deviceSerial", r.external_user_id AS "externalUserId"
       FROM forge.biometric_user_removals r
       WHERE r.branch_id=$1 AND r.next_attempt_at <= now() ORDER BY r.next_attempt_at LIMIT ${RUN_LIMIT}`,
      [b.id],
    );
    for (const user of waiting) if (await removeDoorUser(context, config, b.id, user)) corrected += 1;
  }

  const suspended = (await suspensionsReady(context))
    ? `EXISTS (SELECT 1 FROM forge.member_suspensions sp
         WHERE sp.branch_id=mp.branch_id AND sp.member_id=mp.member_id AND sp.lifted_at IS NULL)`
    : "false";
  const mappings = await context.db.rows<DoorMapping>(
    compare
      ? `WITH grace AS MATERIALIZED (
           SELECT greatest(coalesce((SELECT (st.value->>'graceDays')::int FROM forge.settings st
             WHERE st.branch_id=$1 AND st.key='policies'), 0), 0) AS days)
         SELECT ${mappingFields}
         FROM forge.biometric_member_mappings mp
         JOIN forge.biometric_devices d ON d.branch_id=mp.branch_id AND d.serial_number=mp.device_serial
         JOIN forge.members m ON m.id=mp.member_id
         LEFT JOIN LATERAL (
           SELECT s.start_date, s.end_date + g.days AS end_date FROM forge.memberships s, grace g
           WHERE s.branch_id=$1 AND s.member_id=mp.member_id AND s.status='active' AND s.start_date <= $2::date
             AND s.end_date + g.days >= $2::date AND m.status='active' AND NOT ${suspended}
           ORDER BY s.end_date DESC LIMIT 1) w ON true
         WHERE mp.branch_id=$1 AND d.revoked_at IS NULL AND (${UNFINISHED}
           OR mp.sync_status='synced' AND w.end_date IS NULL AND (mp.access_to IS NULL OR mp.access_to > now())
           OR mp.sync_status IN ('synced','suspended') AND w.end_date IS NOT NULL
             AND ((mp.access_to AT TIME ZONE $3)::date IS DISTINCT FROM w.end_date
               OR (mp.access_from AT TIME ZONE $3)::date IS DISTINCT FROM w.start_date))
         ORDER BY w.end_date IS NOT NULL, mp.updated_at LIMIT ${RUN_LIMIT}`
      : `SELECT ${mappingFields}
         FROM forge.biometric_member_mappings mp
         JOIN forge.biometric_devices d ON d.branch_id=mp.branch_id AND d.serial_number=mp.device_serial
         WHERE mp.branch_id=$1 AND d.revoked_at IS NULL AND ${UNFINISHED}
         ORDER BY mp.updated_at LIMIT ${RUN_LIMIT}`,
    compare ? [b.id, gymDay(b.timeZone), b.timeZone] : [b.id],
  );
  for (const mapping of mappings) {
    const outcome = await syncMappingAgainstIdms(context, config, b.id, b.timeZone, mapping);
    if (outcome.ok) corrected += 1;
    // One silent gateway answers nobody: the rest waits for the next run instead of for ten seconds each.
    else if (unreachable(outcome.problem)) throw outcome.problem;
  }
  return corrected;
}
