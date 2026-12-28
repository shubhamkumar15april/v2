import { identify, type Context, type Route } from "../api/context";
import { json, string } from "../api/input";
import { conflict, invalid } from "../domain/problem";
import { owners } from "../domain/access";
import { gymDay } from "../domain/dates";
import { id } from "../platform/crypto";
import { insert } from "../platform/postgres";
import { audit } from "../services/audit";
import { idempotent } from "../services/idempotency";
import { personDetails, savePersonDetails } from "../services/person-details";
import { openSuspension } from "../services/suspensions";
import { syncMemberDoorAccess } from "../services/door-access";
import { branch, branchClosedAt, branchProjection, type Branch } from "../services/branches";
import { createMemberRecord } from "./members";
import { member } from "../services/member-records";
import { membershipEvent, reconcileMember } from "../services/membership-lifecycle";

const refuse = (message: string): never => conflict(message, "transfer-not-allowed");

type LiveMembership = {
  id: string;
  start_date: string;
  end_date: string;
  cancel_effective_date: string | null;
  plan_name: string;
  /** The newest version of the target branch's active plan with the same name. */
  target_version_id: string | null;
  frozen: boolean;
};

async function liveMemberships(context: Context, branchId: string, memberId: string, targetBranchId: string) {
  return context.db.rows<LiveMembership>(
    `
    SELECT s.id,s.start_date,s.end_date,s.cancel_effective_date,p.name AS plan_name,t.id AS target_version_id,
      (s.status='frozen' OR EXISTS (SELECT 1 FROM forge.freezes f WHERE f.branch_id=s.branch_id AND f.membership_id=s.id
        AND f.status IN ('scheduled','active'))) AS frozen
    FROM forge.memberships s JOIN forge.plan_versions v ON v.id=s.plan_version_id JOIN forge.plans p ON p.id=v.plan_id
    LEFT JOIN LATERAL (SELECT tv.id FROM forge.plans tp JOIN forge.plan_versions tv ON tv.plan_id=tp.id
      WHERE tp.branch_id=$3 AND tp.active AND lower(tp.name)=lower(p.name) ORDER BY tv.version_no DESC LIMIT 1) t ON true
    WHERE s.branch_id=$1 AND s.member_id=$2 AND s.status IN ('active','scheduled','frozen')
    ORDER BY s.start_date,s.id FOR UPDATE OF s
  `,
    [branchId, memberId, targetBranchId],
  );
}

/** Money and open requests stay with the old branch, so they are settled there first. */
async function requireSettled(context: Context, branchId: string, memberId: string) {
  const open = await context.db.one<{ due: number; credit: number; erasure: boolean }>(
    `
    SELECT ((SELECT coalesce(sum(total_minor),0) FROM forge.invoices WHERE branch_id=$1 AND member_id=$2 AND status<>'void')
        -(SELECT coalesce(sum(a.amount_minor),0) FROM forge.payment_allocations a JOIN forge.invoices i ON i.id=a.invoice_id
          WHERE i.branch_id=$1 AND i.member_id=$2 AND i.status<>'void'))::float8 AS due,
      ((SELECT coalesce(sum(amount_minor),0) FROM forge.payments WHERE branch_id=$1 AND member_id=$2)
        -(SELECT coalesce(sum(a.amount_minor),0) FROM forge.payment_allocations a JOIN forge.payments p ON p.id=a.payment_id
          WHERE p.branch_id=$1 AND p.member_id=$2)
        -(SELECT coalesce(sum(r.amount_minor),0) FROM forge.refunds r JOIN forge.payments p ON p.id=r.payment_id
          WHERE p.branch_id=$1 AND p.member_id=$2))::float8 AS credit,
      EXISTS (SELECT 1 FROM forge.deletion_requests WHERE branch_id=$1 AND member_id=$2 AND status='pending') AS erasure
  `,
    [branchId, memberId],
  );
  if (open && open.due > 0) refuse("Settle the member's unpaid invoices before moving them.");
  if (open && open.credit > 0) refuse("Use or refund the member's unallocated credit before moving them.");
  if (open?.erasure) refuse("Decide the member's deletion request before moving them.");
  if (await openSuspension(context, branchId, memberId)) refuse("Lift the member's suspension before moving them.");
}

/** Someone who comes back to a branch they left gets their old record there back, with its member code. */
async function returningRecord(context: Context, branchId: string, m: Awaited<ReturnType<typeof member>>) {
  return context.db.one<{ id: string; memberCode: string }>(
    `
    UPDATE forge.members SET status='active',email=$5,version=version+1 WHERE id=(SELECT id FROM forge.members
      WHERE branch_id=$1 AND phone=$2 AND lower(first_name)=lower($3) AND lower(last_name)=lower($4) AND status='inactive'
      ORDER BY created_at DESC,id LIMIT 1 FOR UPDATE)
    RETURNING id,member_code AS "memberCode"
  `,
    [branchId, m.phone, m.firstName, m.lastName, m.email],
  );
}

/** The portal login follows the member; it signs in again and lands in the new branch. */
async function moveLogin(context: Context, fromMemberId: string, toMemberId: string, targetBranchId: string) {
  const login = await context.db.one<{ id: string }>(
    "UPDATE forge.users SET member_id=$2,version=version+1 WHERE member_id=$1 RETURNING id",
    [fromMemberId, toMemberId],
  );
  if (!login) return;
  await context.db.rows("DELETE FROM forge.user_branches WHERE user_id=$1", [login.id]);
  await context.db.rows("INSERT INTO forge.user_branches (user_id,branch_id) VALUES ($1,$2)", [
    login.id,
    targetBranchId,
  ]);
  await context.db.rows(
    "UPDATE forge.sessions SET revoked_at=now(),revoke_reason='branch_changed' WHERE user_id=$1 AND revoked_at IS NULL",
    [login.id],
  );
}

/**
 * WF-15: moves a member to another branch. The new branch gets a member record and the rest of each running or upcoming
 * plan, at no charge; the old record keeps its invoices, payments and visits and is marked as left. A closed branch may
 * move its members out, but not in.
 */
async function transferMember(context: Context) {
  const input = await json(context);
  const targetId = string(input.branchId, "branchId", 64);
  const reason = string(input.reason, "reason", 300);
  const from = await branch(context);
  const a = identify(context);
  let movedId: string | null = null;
  const response = await idempotent(context, input, async () => {
    const m = await member(context, context.params.id, { lock: true, active: true });
    if (targetId === from.id) invalid("Choose a different branch.");
    const to = await context.db.one<Branch>(`SELECT ${branchProjection} FROM forge.branches b WHERE b.id=$1`, [
      targetId,
    ]);
    if (!to) invalid("The branch to move to was not found.");
    if (await branchClosedAt(context, to.id))
      conflict(`${to.name} is closed and takes no new members.`, "branch-closed");
    if (m.status === "inactive") refuse("This member has left the gym. Bring them back before moving them.");
    const today = gymDay(from.timeZone);
    await reconcileMember(context, from, m.id, today);
    await requireSettled(context, from.id, m.id);
    const live = await liveMemberships(context, from.id, m.id, to.id);
    if (live.some((s) => s.frozen)) refuse("End or call off the member's freeze before moving them.");
    const unmatched = live.find((s) => !s.target_version_id);
    if (unmatched) refuse(`${to.name} has no active plan named "${unmatched.plan_name}". Add it there first.`);

    const target: Context = { ...context, session: { ...a, branchId: to.id } };
    const returning = await returningRecord(context, to.id, m);
    if (returning && m.details && Object.keys(m.details).length > 0)
      await savePersonDetails(context, "members", returning.id, personDetails(m.details));
    const record =
      returning ??
      (await createMemberRecord(target, {
        firstName: m.firstName,
        lastName: m.lastName,
        phone: m.phone,
        email: m.email,
        notes: m.notes,
        details: m.details,
        allowDuplicatePhone: m.allowDuplicatePhone,
        duplicatePhoneReason: m.duplicatePhoneReason,
      }));
    const arrival = gymDay(to.timeZone);
    const memberships = [];
    for (const s of live) {
      await context.db.rows("SELECT forge.cancel_membership($1,$2,$3,now(),$4)", [from.id, s.id, today, a.userId]);
      const startDate = s.start_date > arrival ? s.start_date : arrival;
      if (s.end_date < startDate) continue;
      const moved = {
        id: id("ms"),
        startDate,
        endDate: s.end_date,
        status: startDate > arrival ? "scheduled" : "active",
      };
      await insert(context.db, "memberships", {
        id: moved.id,
        branch_id: to.id,
        member_id: record.id,
        plan_version_id: s.target_version_id,
        start_date: moved.startDate,
        end_date: moved.endDate,
        status: moved.status,
        cancel_effective_date: s.cancel_effective_date,
        price_minor: 0,
        currency: to.currency,
        created_by: a.userId,
        created_at: new Date(),
      });
      await membershipEvent(target, moved.id, "created", moved.startDate, { transferredFromMembershipId: s.id });
      memberships.push(moved);
    }
    await context.db.rows(
      "UPDATE forge.trainer_assignments SET assigned_to=$3 WHERE branch_id=$1 AND member_id=$2 AND assigned_to IS NULL",
      [from.id, m.id, today],
    );
    await context.db.rows("UPDATE forge.members SET status='inactive',version=version+1 WHERE id=$1", [m.id]);
    await moveLogin(context, m.id, record.id, to.id);
    await audit(context, "member.transferred_out", "member", m.id, {
      toBranchId: to.id,
      toMemberId: record.id,
      reason,
    });
    await audit(target, "member.transferred_in", "member", record.id, { fromBranchId: from.id, fromMemberId: m.id });
    movedId = m.id;
    return {
      status: 201,
      body: {
        previousMemberId: m.id,
        memberId: record.id,
        memberCode: record.memberCode,
        branchId: to.id,
        branchName: to.name,
        memberships,
      },
    };
  });
  if (movedId) await syncMemberDoorAccess(context, movedId);
  return response;
}

export const memberTransferRoutes: Route[] = [
  { method: "POST", path: "/members/{id}/transfer", access: owners, handler: transferMember },
];
