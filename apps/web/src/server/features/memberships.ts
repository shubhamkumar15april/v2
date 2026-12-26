import { branch, type Branch } from "./branches";
import { desk, management } from "../domain/access";
import { recordInvoice } from "./billing";
import { addDays, gymDay } from "../domain/dates";
import { audit } from "../services/audit";
import { conflict, forbidden, invalid, missing, Problem } from "../api/problem";
import { identify, type Context, type Route } from "../api/context";
import { day, integer, json, object, optional, string, type Data } from "../api/input";
import { id } from "../platform/crypto";
import { insert } from "../platform/postgres";
import { idempotent } from "../services/idempotency";
import { assignTrainer, createMemberRecord, member } from "./members";
import { syncMemberBiometricsBestEffort } from "./biometrics";

type Membership = {
  id: string;
  member_id: string;
  plan_version_id: string;
  start_date: string;
  end_date: string;
  status: string;
  cancel_effective_date: string | null;
};
type PlanVersion = {
  id: string;
  plan_name: string;
  version_no: number;
  duration_days: number;
  price_minor: string;
  currency: string;
};

export async function reconcileMember(
  context: Context,
  b: Pick<Branch, "id" | "timeZone">,
  memberId: string,
  today: string,
) {
  await context.db.rows("SELECT forge.reconcile_member($1,$2,$3,$4)", [b.id, memberId, today, b.timeZone]);
}

async function lockedMembership(context: Context, b: Branch, today: string): Promise<Membership> {
  const current = await context.db.one<Membership>("SELECT * FROM forge.memberships WHERE id=$1 AND branch_id=$2", [
    context.params.id,
    b.id,
  ]);
  if (!current) missing("Membership not found.");
  await reconcileMember(context, b, current.member_id, today);
  const m = await context.db.one<Membership>(
    "SELECT * FROM forge.memberships WHERE id=$1 AND branch_id=$2 FOR UPDATE",
    [current.id, b.id],
  );
  if (!m) missing("Membership not found.");
  return m;
}

/** WF-22: an optional discount on enrollment or renewal. Management only; the reason is required. */
export type Discount = { minor: number; reason: string } | null;
export function discountInput(context: Context, input: Data): Discount {
  if (input.discountMinor == null) return null;
  const minor = integer(input.discountMinor, "discountMinor");
  if (minor === 0) return null;
  if (!["owner", "manager"].includes(identify(context).role)) forbidden("Only management can apply a discount.");
  return { minor, reason: string(input.discountReason, "discountReason", 200) };
}

async function planVersion(context: Context, planVersionId: string): Promise<PlanVersion> {
  const item = await context.db.one<PlanVersion & { active: boolean }>(
    `
    SELECT v.id,v.version_no,v.duration_days,v.price_minor,v.currency,p.name AS plan_name,p.active
    FROM forge.plan_versions v JOIN forge.plans p ON p.id=v.plan_id
    WHERE p.branch_id=$1 AND v.id=$2 FOR SHARE OF p
  `,
    [identify(context).branchId, planVersionId],
  );
  if (!item) missing("Plan version not found.");
  if (!item.active) invalid("Archived plans cannot be selected.");
  return item;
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

export async function createMembership(
  context: Context,
  b: Branch,
  memberId: string,
  versionId: string,
  startDate: string,
  today: string,
  previousMembershipId: string | null = null,
  discount: Discount = null,
) {
  const a = identify(context);
  const plan = await planVersion(context, versionId);
  if (discount && discount.minor > Number(plan.price_minor)) invalid("discountMinor cannot exceed the plan price.");
  const chargedMinor = Number(plan.price_minor) - (discount?.minor ?? 0);
  const endDate = addDays(startDate, plan.duration_days - 1);
  const conflicting = await context.db.one(
    `
    SELECT 1 FROM forge.memberships m WHERE m.branch_id=$1 AND m.member_id=$2 AND m.status<>'cancelled'
      AND (m.start_date<=$4 AND m.end_date>=$3 OR EXISTS
        (SELECT 1 FROM forge.freezes f WHERE f.membership_id=m.id AND f.status IN ('scheduled','active')))
    LIMIT 1
  `,
    [b.id, memberId, startDate, endDate],
  );
  if (conflicting) conflict("Membership overlaps an existing membership or freeze.", "membership-overlap");
  const membership = { id: id("ms"), startDate, endDate, status: startDate > today ? "scheduled" : "active" };
  // WF-04: someone marked inactive who takes a plan again is back.
  await context.db.rows(
    "UPDATE forge.members SET status='active',version=version+1 WHERE id=$1 AND branch_id=$2 AND status='inactive'",
    [memberId, b.id],
  );
  await insert(context.db, "memberships", {
    id: membership.id,
    branch_id: b.id,
    member_id: memberId,
    plan_version_id: plan.id,
    start_date: startDate,
    end_date: endDate,
    status: membership.status,
    price_minor: chargedMinor,
    currency: plan.currency,
    previous_membership_id: previousMembershipId,
    created_by: a.userId,
    created_at: new Date(),
  });
  const invoice = await recordInvoice(
    context,
    b,
    memberId,
    today,
    addDays(today, 7),
    [
      {
        description: `${previousMembershipId ? "Renewal: " : ""}${plan.plan_name} (v${plan.version_no})`,
        quantity: 1,
        unitPriceMinor: chargedMinor,
        planVersionId: plan.id,
      },
    ],
    membership.id,
    plan.currency,
  );
  await membershipEvent(
    context,
    membership.id,
    previousMembershipId ? "renewed" : "created",
    startDate,
    discount
      ? { listPriceMinor: Number(plan.price_minor), discountMinor: discount.minor, discountReason: discount.reason }
      : {},
  );
  await audit(
    context,
    previousMembershipId ? "membership.renewed" : "enrollment.created",
    "membership",
    membership.id,
    {
      memberId,
      invoiceNumber: invoice.number,
      ...(previousMembershipId ? { previousMembershipId } : {}),
      ...(discount ? { discountMinor: discount.minor, discountReason: discount.reason } : {}),
    },
  );
  return { membership, invoice };
}

async function enroll(context: Context) {
  const input = await json(context);
  const b = await branch(context);
  const memberId = optional(input.memberId, "memberId", 64);
  const trainerId = optional(input.trainerId, "trainerId", 64);
  const versionId = string(input.planVersionId, "planVersionId", 64);
  const startDate = day(input.startDate, "startDate");
  if (Boolean(memberId) === Boolean(input.member))
    invalid("Select an existing member or enter the new member's details.");
  const discount = discountInput(context, input);
  const today = gymDay(b.timeZone);
  let affectedMemberId: string | null = null;
  const response = await idempotent(context, input, async () => {
    const m = memberId
      ? await member(context, memberId, { lock: true })
      : await createMemberRecord(context, object(input.member));
    if (m.status === "anonymized") conflict("Anonymized members cannot be enrolled.");
    if (memberId) await reconcileMember(context, b, memberId, today);
    const result = await createMembership(context, b, m.id, versionId, startDate, today, null, discount);
    if (trainerId) await assignTrainer(context, m.id, trainerId, today);
    affectedMemberId = m.id;
    return {
      status: 201,
      location: `/members/${m.id}`,
      body: { member: { id: m.id, memberCode: m.memberCode }, ...result },
    };
  });
  if (affectedMemberId) await syncMemberBiometricsBestEffort(context, affectedMemberId);
  return response;
}

async function renew(context: Context) {
  const input = await json(context);
  const b = await branch(context);
  const today = gymDay(b.timeZone);
  const versionId = string(input.planVersionId, "planVersionId", 64);
  const discount = discountInput(context, input);
  let renewedMemberId: string | null = null;
  const response = await idempotent(context, input, async () => {
    const previous = await lockedMembership(context, b, today);
    const m = await member(context, previous.member_id, { active: true });
    const existing = await context.db.one<{ membership: unknown; invoice: unknown }>(
      `
      SELECT jsonb_build_object('id',s.id,'startDate',s.start_date,'endDate',s.end_date,'status',s.status) AS membership,
        jsonb_build_object('id',i.id,'number',i.number,'totalMinor',i.total_minor,'currency',i.currency,'status',i.status) AS invoice
      FROM forge.memberships s JOIN forge.invoices i ON i.membership_id=s.id
      WHERE s.branch_id=$1 AND s.previous_membership_id=$2
    `,
      [b.id, previous.id],
    );
    if (existing) return { status: 201, location: `/members/${m.id}`, body: existing };
    if (
      !["active", "expired"].includes(previous.status) ||
      previous.cancel_effective_date ||
      (await context.db.one(
        `
      SELECT 1 FROM forge.memberships WHERE branch_id=$1 AND member_id=$2 AND status<>'cancelled' AND start_date>$3 LIMIT 1
    `,
        [b.id, m.id, previous.start_date],
      ))
    ) {
      conflict(
        "Only the latest active or expired membership without scheduled cancellation can be renewed.",
        "renewal-not-allowed",
      );
    }
    const earliest = previous.end_date >= today ? addDays(previous.end_date, 1) : today;
    const startDate = input.startDate ? day(input.startDate, "startDate") : earliest;
    if (startDate < earliest) invalid(`Renewal startDate cannot precede ${earliest}.`);
    const result = await createMembership(context, b, m.id, versionId, startDate, today, previous.id, discount);
    renewedMemberId = m.id;
    return { status: 201, location: `/members/${m.id}`, body: result };
  });
  if (renewedMemberId) await syncMemberBiometricsBestEffort(context, renewedMemberId);
  return response;
}

function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
}

type FreezeState = {
  id: string;
  status: string;
  startDate: string;
  plannedResumeDate: string;
  remainingDays: number;
  resumedOn: string | null;
  newEndDate: string | null;
};

/** The membership as it stands after a PATCH, with the freeze that PATCH started or ended. */
async function membershipState(context: Context, membershipId: string, freeze: FreezeState | null) {
  const row = await context.db.one<{ id: string; status: string; endDate: string; autoRenew: boolean }>(
    `SELECT id,status,end_date AS "endDate",coalesce((to_jsonb(s)->>'auto_renew')::bool,false) AS "autoRenew"
     FROM forge.memberships s WHERE id=$1`,
    [membershipId],
  );
  return { ...row, freeze };
}

async function freeze(context: Context, input: Data) {
  const startDate = day(input.startDate, "startDate");
  const plannedResumeDate = day(input.plannedResumeDate, "plannedResumeDate");
  const reason = string(input.reason, "reason", 300);
  const b = await branch(context);
  const a = identify(context);
  const today = gymDay(b.timeZone);
  const out = await context.db.transaction(async () => {
    const m = await lockedMembership(context, b, today);
    if (m.status !== "active" || m.cancel_effective_date)
      conflict("Cannot freeze this membership.", "freeze-not-allowed");
    if (startDate < today || startDate > m.end_date || plannedResumeDate <= startDate)
      invalid("Invalid freeze date range.");
    const p = await context.db.one<{ freeze_allowed: boolean; max_freeze_days: number; branch_max: number }>(
      `
      SELECT v.freeze_allowed,v.max_freeze_days,coalesce((settings.value->>'maxFreezeDays')::int,30) AS branch_max
      FROM forge.plan_versions v LEFT JOIN forge.settings settings ON settings.branch_id=$2 AND settings.key='policies' WHERE v.id=$1
    `,
      [m.plan_version_id, b.id],
    );
    if (!p?.freeze_allowed) throw new Problem(422, "freeze-not-allowed", "Plan version does not allow freezing.");
    const cap = Math.min(p.max_freeze_days, p.branch_max);
    if (daysBetween(startDate, plannedResumeDate) > cap)
      throw new Problem(422, "freeze-limit-exceeded", `Maximum freeze length is ${cap} days.`);
    if (
      await context.db.one(
        "SELECT 1 FROM forge.memberships WHERE branch_id=$1 AND member_id=$2 AND status<>'cancelled' AND start_date>$3",
        [b.id, m.member_id, m.end_date],
      )
    ) {
      conflict("Cannot freeze a membership with a later membership.", "freeze-not-allowed");
    }
    const freezes = await context.db.rows<{ status: string; start_date: string }>(
      "SELECT status,start_date FROM forge.freezes WHERE membership_id=$1 AND branch_id=$2",
      [m.id, b.id],
    );
    if (freezes.some((item) => ["active", "scheduled"].includes(item.status)))
      conflict("Membership already has a pending freeze.", "freeze-conflict");
    if (
      freezes.filter(
        (item) =>
          item.status !== "cancelled" && item.start_date >= addDays(startDate, -364) && item.start_date <= startDate,
      ).length >= 2
    ) {
      throw new Problem(422, "freeze-limit-exceeded", "Maximum of two freezes per rolling 365 days.");
    }
    const immediate = startDate === today;
    const data = {
      id: id("frz"),
      status: immediate ? "active" : "scheduled",
      startDate,
      plannedResumeDate,
      remainingDays: immediate ? daysBetween(startDate, m.end_date) + 1 : 0,
    };
    await insert(context.db, "freezes", {
      id: data.id,
      branch_id: b.id,
      membership_id: m.id,
      start_date: startDate,
      planned_resume_date: plannedResumeDate,
      remaining_days: data.remainingDays,
      status: data.status,
      reason,
      created_by: a.userId,
      created_at: new Date(),
    });
    if (immediate) await context.db.rows("UPDATE forge.memberships SET status='frozen' WHERE id=$1", [m.id]);
    await membershipEvent(context, m.id, immediate ? "frozen" : "freeze_scheduled", startDate);
    await audit(context, "membership.freeze", "membership", m.id);
    return {
      memberId: m.member_id,
      immediate,
      body: await membershipState(context, m.id, { ...data, resumedOn: null, newEndDate: null }),
    };
  });
  if (out.immediate) await syncMemberBiometricsBestEffort(context, out.memberId);
  return out.body;
}

async function resume(context: Context) {
  const b = await branch(context);
  const today = gymDay(b.timeZone);
  const out = await context.db.transaction(async () => {
    const m = await lockedMembership(context, b, today);
    const f = await context.db.one<{
      id: string;
      status: string;
      remaining_days: number;
      start_date: string;
      planned_resume_date: string;
    }>(
      `SELECT id,status,remaining_days,start_date,planned_resume_date FROM forge.freezes
       WHERE branch_id=$1 AND membership_id=$2 AND status IN ('active','scheduled') ORDER BY status LIMIT 1 FOR UPDATE`,
      [b.id, m.id],
    );
    // A freeze planned for a later day has changed nothing yet, so calling it off leaves the end date as it is.
    if (m.status === "active" && f?.status === "scheduled") {
      await context.db.rows("UPDATE forge.freezes SET status='cancelled' WHERE id=$1", [f.id]);
      await membershipEvent(context, m.id, "freeze_cancelled", today);
      await audit(context, "membership.freeze_cancelled", "membership", m.id);
      return {
        memberId: m.member_id,
        body: await membershipState(context, m.id, {
          id: f.id,
          status: "cancelled",
          startDate: f.start_date,
          plannedResumeDate: f.planned_resume_date,
          remainingDays: f.remaining_days,
          resumedOn: null,
          newEndDate: null,
        }),
      };
    }
    if (m.status !== "frozen" || f?.status !== "active")
      conflict("Membership does not have an active freeze to resume.");
    const endDate = addDays(today, f.remaining_days - 1);
    await context.db.rows("UPDATE forge.freezes SET status='resumed',resumed_on=$2,new_end_date=$3 WHERE id=$1", [
      f.id,
      today,
      endDate,
    ]);
    await context.db.rows("UPDATE forge.memberships SET status='active',end_date=$2 WHERE id=$1", [m.id, endDate]);
    await membershipEvent(context, m.id, "resumed", today, { oldEndDate: m.end_date, newEndDate: endDate });
    await audit(context, "membership.resumed", "membership", m.id);
    return {
      memberId: m.member_id,
      body: await membershipState(context, m.id, {
        id: f.id,
        status: "resumed",
        startDate: f.start_date,
        plannedResumeDate: f.planned_resume_date,
        remainingDays: f.remaining_days,
        resumedOn: today,
        newEndDate: endDate,
      }),
    };
  });
  await syncMemberBiometricsBestEffort(context, out.memberId);
  return out.body;
}

async function cancelMembership(context: Context) {
  const input = await json(context);
  const b = await branch(context);
  const a = identify(context);
  const today = gymDay(b.timeZone);
  const effective = input.effectiveDate ? day(input.effectiveDate, "effectiveDate") : today;
  // Owner decision: cancelling needs a typed reason, kept on the audit row (both immediate and scheduled).
  const reason = string(input.reason, "reason", 300);
  const out = await context.db.transaction(async () => {
    const m = await lockedMembership(context, b, today);
    if (["cancelled", "expired"].includes(m.status)) conflict("Membership is already terminal.");
    if (effective < today && effective < m.start_date)
      invalid("effectiveDate cannot be backdated before the membership start date.");
    const immediate = effective <= today;
    let endDate = m.end_date;
    if (immediate) {
      const result = await context.db.one<{ end_date: string }>(
        "SELECT forge.cancel_membership($1,$2,$3,now(),$4) AS end_date",
        [b.id, m.id, effective, a.userId],
      );
      endDate = result?.end_date ?? endDate;
    } else {
      await context.db.rows("UPDATE forge.memberships SET cancel_effective_date=$2 WHERE id=$1", [m.id, effective]);
      await membershipEvent(context, m.id, "cancel_scheduled", effective);
    }
    await audit(context, "membership.cancel", "membership", m.id, { reason });
    return {
      memberId: m.member_id,
      immediate,
      body: {
        id: m.id,
        status: immediate ? "cancelled" : m.status,
        endDate,
        cancelEffectiveDate: immediate ? m.cancel_effective_date : effective,
      },
    };
  });
  if (out.immediate) await syncMemberBiometricsBestEffort(context, out.memberId);
  return out.body;
}

/**
 * WF-11/12 upgrade or downgrade, effective today: the current membership is cancelled today and a new one on the
 * chosen plan starts today with its own invoice. No automatic proration (policy default, see FINDINGS.md);
 * management can credit the unused part with a discount on the new membership.
 */
async function changePlan(context: Context) {
  const input = await json(context);
  const b = await branch(context);
  const a = identify(context);
  const today = gymDay(b.timeZone);
  const versionId = string(input.planVersionId, "planVersionId", 64);
  const discount = discountInput(context, input);
  let changedMemberId: string | null = null;
  const response = await idempotent(context, input, async () => {
    const current = await lockedMembership(context, b, today);
    const m = await member(context, current.member_id, { active: true });
    if (current.status !== "active" || current.cancel_effective_date)
      conflict(
        "Only an active membership without a scheduled cancellation can change plan.",
        "plan-change-not-allowed",
      );
    if (current.plan_version_id === versionId) invalid("Choose a different plan version.");
    if (
      await context.db.one(
        "SELECT 1 FROM forge.memberships WHERE branch_id=$1 AND member_id=$2 AND id<>$3 AND status<>'cancelled' AND start_date>$4 LIMIT 1",
        [b.id, m.id, current.id, current.start_date],
      )
    ) {
      conflict("Cannot change plan while a later membership exists.", "plan-change-not-allowed");
    }
    // Keep future bookings for now: the bookings the new membership does not cover are cancelled below.
    await context.db.rows("SELECT forge.cancel_membership($1,$2,$3,'infinity'::timestamptz,$4)", [
      b.id,
      current.id,
      today,
      a.userId,
    ]);
    const result = await createMembership(context, b, m.id, versionId, today, today, null, discount);
    await context.db.rows(
      `UPDATE forge.bookings bk SET status='cancelled',cancelled_at=now()
       FROM forge.classes c JOIN forge.branches br ON br.id=c.branch_id
       WHERE c.id=bk.class_id AND c.branch_id=$1 AND bk.branch_id=$1 AND bk.member_id=$2
         AND bk.status IN ('booked','waitlisted') AND c.starts_at>=now()
         AND NOT EXISTS (SELECT 1 FROM forge.memberships o WHERE o.branch_id=$1 AND o.member_id=$2
           AND o.status IN ('active','scheduled','frozen')
           AND (c.starts_at AT TIME ZONE br.time_zone)::date BETWEEN o.start_date AND o.end_date)`,
      [b.id, m.id],
    );
    await membershipEvent(context, current.id, "plan_changed", today, {
      toMembershipId: result.membership.id,
      fromPlanVersionId: current.plan_version_id,
      toPlanVersionId: versionId,
    });
    await audit(context, "membership.plan_changed", "membership", current.id, {
      memberId: m.id,
      toMembershipId: result.membership.id,
      invoiceNumber: result.invoice.number,
    });
    changedMemberId = m.id;
    return {
      status: 201,
      location: `/members/${m.id}`,
      body: { previousMembership: { id: current.id, status: "cancelled", endDate: today }, ...result },
    };
  });
  if (changedMemberId) await syncMemberBiometricsBestEffort(context, changedMemberId);
  return response;
}

/** WF-18: marks a membership for the auto-renew run (renewal invoices only; nothing is charged automatically). */
async function setAutoRenew(context: Context, input: Data) {
  if (typeof input.autoRenew !== "boolean") invalid("autoRenew must be true or false.");
  const a = identify(context);
  return context.db.transaction(async () => {
    const m = await context.db.one<{ id: string; status: string; auto_renew: boolean }>(
      "SELECT id,status,auto_renew FROM forge.memberships WHERE id=$1 AND branch_id=$2 FOR UPDATE",
      [context.params.id, a.branchId],
    );
    if (!m) missing("Membership not found.");
    if (input.autoRenew && ["cancelled", "expired"].includes(m.status)) conflict("Membership is already terminal.");
    if (m.auto_renew !== input.autoRenew) {
      await context.db.rows("UPDATE forge.memberships SET auto_renew=$2 WHERE id=$1", [m.id, input.autoRenew]);
      await audit(context, "membership.auto_renew", "membership", m.id, { autoRenew: input.autoRenew });
    }
    return membershipState(context, m.id, null);
  });
}

/**
 * PATCH /memberships/{id}: one change per request. `autoRenew` sets the flag; `freeze` with dates and a reason
 * freezes the membership; `freeze: null` ends the current freeze today, or calls off one planned for later.
 */
async function patchMembership(context: Context) {
  const input = await json(context);
  if ((input.freeze === undefined) === (input.autoRenew === undefined)) invalid("Send either freeze or autoRenew.");
  if (input.autoRenew !== undefined) return setAutoRenew(context, input);
  return input.freeze === null ? resume(context) : freeze(context, object(input.freeze));
}

export const membershipRoutes: Route[] = [
  { method: "POST", path: "/enrollments", access: desk, handler: enroll },
  { method: "POST", path: "/memberships/{id}/renew", access: desk, handler: renew },
  { method: "PATCH", path: "/memberships/{id}", access: desk, handler: patchMembership },
  { method: "POST", path: "/memberships/{id}/cancel", access: management, handler: cancelMembership },
  { method: "POST", path: "/memberships/{id}/change-plan", access: management, handler: changePlan },
];
