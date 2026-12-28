// Bringing a member's memberships up to date and recording what happened to them, for every feature that changes one.
import { identify, type Context } from "../api/context";
import type { Branch } from "../domain/access";
import { suspendedProblem, suspensionsReady } from "./suspensions";

export async function reconcileMember(
  context: Context,
  b: Pick<Branch, "id" | "timeZone">,
  memberId: string,
  today: string,
) {
  await context.db.rows("SELECT forge.reconcile_member($1,$2,$3,$4)", [b.id, memberId, today, b.timeZone]);
}

/** For a check-in or booking, with the member's row locked: refuses a suspended member, else `reconcileMember`. */
export async function reconcileVisitor(
  context: Context,
  b: Pick<Branch, "id" | "timeZone">,
  memberId: string,
  today: string,
) {
  if (!(await suspensionsReady(context))) return reconcileMember(context, b, memberId, today);
  // One trip. A refusal rolls the whole transaction back, so what was brought up to date for it is not kept.
  const row = await context.db.one<{ suspended: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM forge.member_suspensions WHERE branch_id=$1 AND member_id=$2 AND lifted_at IS NULL)
       AS suspended, forge.reconcile_member($1,$2,$3,$4)`,
    [b.id, memberId, today, b.timeZone],
  );
  if (row?.suspended) throw suspendedProblem();
}

export async function membershipEvent(
  context: Context,
  membershipId: string,
  type: string,
  on: string,
  payload: Record<string, unknown> = {},
) {
  const s = identify(context);
  await context.db.rows("SELECT forge.append_membership_event($1,$2,$3,$4,$5,$6::jsonb)", [
    s.branchId,
    membershipId,
    type,
    on,
    s.userId,
    JSON.stringify(payload),
  ]);
}
