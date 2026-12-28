// Member suspension lookups shared by check-in, booking, biometrics and the front-desk routes (WF-13/14).
import type { Context } from "../api/context";
import { Problem } from "../domain/problem";
import { tableReady } from "./table-ready";

/** False until 20261221000300_operational_workflows.sql is applied; before that nobody can be suspended. */
export const suspensionsReady = (context: Context) => tableReady(context, "forge.member_suspensions");

/** The member's open suspension, if any (check-in, booking and device access refuse suspended members). */
export async function openSuspension(context: Context, branchId: string, memberId: string) {
  if (!(await suspensionsReady(context))) return null;
  return context.db.one<{ id: string; reason: string; suspendedAt: Date }>(
    `SELECT id,reason,suspended_at AS "suspendedAt" FROM forge.member_suspensions
     WHERE branch_id=$1 AND member_id=$2 AND lifted_at IS NULL`,
    [branchId, memberId],
  );
}

/** Ids of the given members that are suspended, in one query. */
export async function suspendedMemberIds(context: Context, branchId: string, memberIds: string[]) {
  if (memberIds.length === 0 || !(await suspensionsReady(context))) return new Set<string>();
  const rows = await context.db.rows<{ member_id: string }>(
    "SELECT member_id FROM forge.member_suspensions WHERE branch_id=$1 AND member_id=ANY($2::text[]) AND lifted_at IS NULL",
    [branchId, memberIds],
  );
  return new Set(rows.map((row) => row.member_id));
}

export const suspendedProblem = () => new Problem(403, "member-suspended", "Member is suspended.");

/** The member's newest 50 suspensions, open one first. */
export async function listSuspensions(context: Context, branchId: string, memberId: string) {
  if (!(await suspensionsReady(context))) return [];
  return context.db.rows(
    `SELECT id,reason,suspended_at AS "suspendedAt",suspended_by AS "suspendedBy",lifted_at AS "liftedAt",
       lifted_by AS "liftedBy",lift_note AS "liftNote"
     FROM forge.member_suspensions WHERE branch_id=$1 AND member_id=$2 ORDER BY suspended_at DESC,id LIMIT 50`,
    [branchId, memberId],
  );
}
