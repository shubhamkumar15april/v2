// Front-desk workflows added from the workflow specification (docs/audit/WORKFLOWS.md, round 8):
// WF-26 check-out and occupancy, WF-13/14 member suspension and reactivation.
import type { Branch } from "../services/branches";
import { desk, management } from "../domain/access";
import { json, optional, string, type Data } from "../api/input";
import { audit } from "../services/audit";
import { conflict, invalid, missing } from "../domain/problem";
import { identify, type Context, type Route } from "../api/context";
import { gymDay } from "../domain/dates";
import { id } from "../platform/crypto";
import { insert } from "../platform/postgres";
import { member } from "../services/member-records";
import { syncMemberDoorAccess } from "../services/door-access";
import { openSuspension } from "../services/suspensions";
import { tableReady } from "../services/table-ready";

/**
 * Whether 20261221000300_operational_workflows.sql is applied. Until it is, the attendance log and check-in keep working;
 * only check-out and who is inside are unavailable.
 */
const checkOutsReady = (context: Context) => tableReady(context, "forge.attendance_checkouts");

async function checkOut(context: Context) {
  const a = identify(context);
  const row = await context.db.transaction(async () => {
    // No FOR UPDATE: forge_runtime cannot update attendance (append-only), and a row lock needs that right. The
    // primary key of attendance_checkouts keeps a second check-out from being recorded.
    const attendance = await context.db.one<{ id: string; member_id: string; checked_in_at: Date }>(
      "SELECT id,member_id,checked_in_at FROM forge.attendance WHERE id=$1 AND branch_id=$2",
      [context.params.id, a.branchId],
    );
    if (!attendance) missing("Check-in not found.");
    if (!(await checkOutsReady(context))) conflict("Check-out needs the latest database update first.");
    const now = new Date();
    if (now <= attendance.checked_in_at) conflict("Check-out must be after the check-in time.");
    const inserted = await context.db.rows<{ checked_out_at: Date }>(
      `INSERT INTO forge.attendance_checkouts (attendance_id,branch_id,checked_out_at,recorded_by)
       VALUES ($1,$2,$3,$4) ON CONFLICT (attendance_id) DO NOTHING RETURNING checked_out_at`,
      [attendance.id, a.branchId, now, a.userId],
    );
    if (inserted.length === 0) conflict("Member is already checked out.", "already-checked-out");
    await audit(context, "attendance.checked_out", "attendance", attendance.id, { memberId: attendance.member_id });
    return {
      attendanceId: attendance.id,
      memberId: attendance.member_id,
      checkedInAt: attendance.checked_in_at.toISOString(),
      checkedOutAt: now.toISOString(),
    };
  });
  return row;
}

/** Who is in the gym now; null while the database cannot record check-outs, because "inside" is then not known. */
export async function occupancy(context: Context, b: Branch) {
  if (!(await checkOutsReady(context))) return null;
  const today = gymDay(b.timeZone);
  const totals = await context.db.one<{ checkedIn: number; inside: number }>(
    `SELECT count(*)::int AS "checkedIn",
       count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM forge.attendance_checkouts c WHERE c.attendance_id=a.id))::int AS inside
     FROM forge.attendance a WHERE a.branch_id=$1 AND a.gym_day=$2`,
    [b.id, today],
  );
  const present = await context.db.rows(
    `SELECT a.id AS "attendanceId",a.member_id AS "memberId",m.member_code AS "memberCode",
       trim(m.first_name||' '||m.last_name) AS "memberName",a.checked_in_at AS "checkedInAt"
     FROM forge.attendance a JOIN forge.members m ON m.id=a.member_id AND m.branch_id=a.branch_id
     WHERE a.branch_id=$1 AND a.gym_day=$2
       AND NOT EXISTS (SELECT 1 FROM forge.attendance_checkouts c WHERE c.attendance_id=a.id)
     ORDER BY a.checked_in_at DESC,a.id LIMIT 200`,
    [b.id, today],
  );
  return { gymDay: today, checkedIn: totals?.checkedIn ?? 0, inside: totals?.inside ?? 0, present };
}

async function suspend(context: Context, input: Data) {
  const a = identify(context);
  const reason = string(input.reason, "reason", 300);
  const result = await context.db.transaction(async () => {
    const m = await member(context, context.params.id, { lock: true });
    if (m.status === "anonymized") conflict("Anonymized members cannot be suspended.");
    if (await openSuspension(context, a.branchId, m.id)) conflict("Member is already suspended.", "already-suspended");
    const row = { id: id("msp"), suspendedAt: new Date() };
    await insert(context.db, "member_suspensions", {
      id: row.id,
      branch_id: a.branchId,
      member_id: m.id,
      reason,
      suspended_at: row.suspendedAt,
      suspended_by: a.userId,
    });
    await audit(context, "member.suspended", "member", m.id, { suspensionId: row.id });
    return { id: row.id, memberId: m.id, suspended: true, changedAt: row.suspendedAt.toISOString() };
  });
  await syncMemberDoorAccess(context, result.memberId);
  return result;
}

async function reactivate(context: Context, input: Data) {
  const a = identify(context);
  const note = optional(input.note, "note", 300);
  const result = await context.db.transaction(async () => {
    const m = await member(context, context.params.id, { lock: true });
    const open = await openSuspension(context, a.branchId, m.id);
    if (!open) conflict("Member is not suspended.", "not-suspended");
    const liftedAt = new Date();
    await context.db.rows(
      "UPDATE forge.member_suspensions SET lifted_at=$2,lifted_by=$3,lift_note=$4 WHERE id=$1 AND lifted_at IS NULL",
      [open.id, liftedAt, a.userId, note],
    );
    await audit(context, "member.reactivated", "member", m.id, { suspensionId: open.id });
    return { id: open.id, memberId: m.id, suspended: false, changedAt: liftedAt.toISOString() };
  });
  await syncMemberDoorAccess(context, result.memberId);
  return result;
}

/** One switch for both directions, so the two states cannot be set by two different operations. */
async function setSuspension(context: Context) {
  const input = await json(context);
  if (typeof input.suspended !== "boolean") invalid("suspended must be true or false.");
  return input.suspended ? suspend(context, input) : reactivate(context, input);
}

export const frontDeskRoutes: Route[] = [
  { method: "POST", path: "/check-ins/{id}/check-out", access: desk, handler: checkOut },
  { method: "PUT", path: "/members/{id}/suspension", access: management, handler: setSuspension },
];
