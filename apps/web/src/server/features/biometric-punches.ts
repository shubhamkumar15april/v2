// Door punches: fetching them from the gateway, turning them into check-ins, and the desk's review of the unclear ones.
import { desk, management } from "../domain/access";
import { can } from "../domain/permissions";
import { gymDay, parseDeviceLocalPunchAt } from "../domain/dates";
import { conflict, forbidden, invalid, missing } from "../domain/problem";
import { branchClosedProblem } from "../api/closed-branch";
import { identify, type Context, type Route } from "../api/context";
import { choice, day, integer, json, jsonOrEmpty, limit, optional, queryKeys, string } from "../api/input";
import { decodeKeysetCursor, finalizeKeysetPage } from "../api/pagination";
import { idmsGetPunchData, type IdmsPunchRecord } from "../platform/biometric-idms";
import { classifyBiometricPunch } from "../platform/biometric-punches";
import { id } from "../platform/crypto";
import { insert } from "../platform/postgres";
import { audit, type AuditActor } from "../services/audit";
import { branch, type Branch } from "../services/branches";
import { loadActiveConnector, syncMemberDoorAccess, verifyBranchDevice } from "../services/door-access";
import { member, memberAccess } from "../services/member-records";
import { reconcileMember } from "../services/membership-lifecycle";
import { suspendedMemberIds, suspendedProblem } from "../services/suspensions";
import { throttle } from "./identity/credentials";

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
         OR (date_trunc('milliseconds', p.punch_at AT TIME ZONE 'UTC'), date_trunc('milliseconds', p.created_at AT TIME ZONE 'UTC'), p.id)
             < ($4::timestamptz AT TIME ZONE 'UTC', $5::timestamptz AT TIME ZONE 'UTC', $6::text))
     ORDER BY date_trunc('milliseconds', p.punch_at AT TIME ZONE 'UTC') DESC, date_trunc('milliseconds', p.created_at AT TIME ZONE 'UTC') DESC, p.id DESC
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

/** Punches stored in one transaction, so a busy gym's first fetch never holds its members' rows for long. */
const PUNCHES_PER_SAVE = 200;

/** The gateway and the user behind a punch, separated by a character neither can hold. */
const punchKey = (...parts: string[]) => parts.join("\u0000");

/**
 * Fetches and stores one branch's punches: the desk's button and the scheduled job (scheduled-jobs.ts) share it.
 * `auditEmpty: false` writes no audit row when nothing was new. Punches are stored oldest first, PUNCHES_PER_SAVE at a
 * time with an audit row each; if one save fails, the earlier ones stay and the next fetch brings the rest.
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
  const nothing = { inserted: 0, admitted: 0, needsReview: 0, cooldownDuplicates: 0 };
  const found = { fetched: sortedPunches.length, replayedSkipped: usable.length - punches.length };
  if (punches.length === 0 && !auditEmpty) return { message: res.message, fromDate, toDate, ...found, ...nothing };

  const summary: PunchCounts = { fetched: 0, replayedSkipped: 0, ...nothing };
  for (let from = 0; from === 0 || from < punches.length; from += PUNCHES_PER_SAVE) {
    const saved = await storePunches(context, b, punches.slice(from, from + PUNCHES_PER_SAVE), {
      // The first audit row says what the whole fetch brought; the rows together add up to the answer.
      counts: { ...nothing, ...(from === 0 ? found : { fetched: 0, replayedSkipped: 0 }) },
      serverNow,
      maxSkewMinutes,
      actor,
      recordedBy,
    });
    for (const key of Object.keys(saved) as (keyof PunchCounts)[]) summary[key] += saved[key];
  }
  return { message: res.message, fromDate, toDate, ...summary };
}

interface PunchCounts {
  fetched: number;
  inserted: number;
  replayedSkipped: number;
  admitted: number;
  needsReview: number;
  cooldownDuplicates: number;
}
interface NewPunch {
  raw: IdmsPunchRecord;
  devSerial: string;
  extUser: string;
  rawTime: string;
}

/** Turns one batch of new punches into check-ins or review items, in one transaction. */
function storePunches(
  context: Context,
  b: Pick<Branch, "id" | "timeZone">,
  punches: NewPunch[],
  {
    counts,
    serverNow,
    maxSkewMinutes,
    actor,
    recordedBy,
  }: { counts: PunchCounts; serverNow: Date; maxSkewMinutes: number; actor: AuditActor; recordedBy: string },
): Promise<PunchCounts> {
  return context.db.transaction(async () => {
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

    await audit(context, "biometric.punches_ingested", "branch", b.id, { ...counts }, actor);
    return counts;
  });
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
      if (!active && !can(actor, "attendance.override")) {
        forbidden("Only Owners or Managers may admit inactive/frozen biometric punches via override.");
      }
    }

    if (targetMemberId) {
      if (!can(actor, "devices.manage")) {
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
  if (targetMemberId && "memberId" in result && result.memberId) await syncMemberDoorAccess(context, result.memberId);
  return result;
}

export const biometricPunchRoutes: Route[] = [
  { method: "GET", path: "/integrations/biometrics/punches", access: desk, handler: listPunches },
  { method: "POST", path: "/integrations/biometrics/punches/ingest", access: management, handler: ingestPunches },
  { method: "POST", path: "/integrations/biometrics/punches/{id}/resolve", access: desk, handler: resolvePunch },
];
