import { branch, sessionBranch } from "../services/branches";
import { portalRoles } from "../domain/access";
import { jsonObjectString, day, json, optional, string } from "../api/input";
import { audit } from "../services/audit";
import { conflict, forbidden, missing } from "../domain/problem";
import { created, identify, type Context, type Route } from "../api/context";
import { gymDay } from "../domain/dates";
import { id } from "../platform/crypto";
import { openHealth, sealHealth } from "../platform/health-crypto";
import { insert } from "../platform/postgres";
import { csvDownload } from "../api/csv";
import { throttle } from "./identity/credentials";
import { membershipsSql, type MembershipRow } from "./members";
import { member, memberAccessSql } from "../services/member-records";

const healthDisclaimer =
  "Workouts and body measurements are non-medical, non-nutrition fitness tracking notes and do not constitute professional medical advice.";

async function healthMember(context: Context, memberId: string, trainerOnly = false, lock = false) {
  const a = identify(context);
  if (a.role !== "trainer" && (trainerOnly || a.role !== "member" || a.memberId !== memberId))
    missing("Member not found.");
  return member(context, memberId, { active: true, lock });
}

async function writeWorkout(context: Context, newPlan: boolean) {
  const a = identify(context);
  const input = await json(context);
  const content = jsonObjectString(input.contentJson || "{}", "contentJson");
  if (a.role !== "trainer" || !a.trainerId) missing("Workout plan not found.");
  const trainerId = a.trainerId;
  return context.db.transaction(async () => {
    const existing = newPlan
      ? null
      : await context.db.one<{ id: string; member_id: string; title: string }>(
          "SELECT id,title,member_id FROM forge.workout_plans WHERE id=$1 AND branch_id=$2 FOR UPDATE",
          [context.params.id, a.branchId],
        );
    if (!newPlan && !existing) missing("Workout plan not found.");
    const m = await healthMember(context, existing?.member_id ?? context.params.id ?? "", true, true);
    const planId = existing?.id ?? id("wp");
    const title = existing?.title ?? string(input.title, "title");
    let versionNo = 1;
    if (!existing)
      await insert(context.db, "workout_plans", {
        id: planId,
        branch_id: a.branchId,
        member_id: m.id,
        trainer_id: trainerId,
        title,
        created_at: new Date(),
      });
    else {
      const max = await context.db.one<{ last: number }>(
        "SELECT coalesce(max(version_no),0) AS last FROM forge.workout_plan_versions WHERE plan_id=$1",
        [planId],
      );
      versionNo = (max?.last ?? 0) + 1;
    }
    const versionId = id("wpv");
    await insert(context.db, "workout_plan_versions", {
      id: versionId,
      plan_id: planId,
      version_no: versionNo,
      content,
      created_by: a.userId,
      created_at: new Date(),
    });
    await audit(context, newPlan ? "workout_plan.created" : "workout_plan.version_created", "workout_plan", planId, {
      versionNo,
    });
    return created(
      context,
      `/members/${m.id}/workout-plans`,
      newPlan
        ? { id: planId, title, draftVersionId: versionId, versionNo }
        : { id: versionId, versionNo, published: false },
    );
  });
}

async function publishWorkout(context: Context) {
  const a = identify(context);
  if (a.role !== "trainer" || !a.trainerId) missing("Workout plan not found.");
  return context.db.transaction(async () => {
    const plan = await context.db.one<{ id: string; member_id: string }>(
      "SELECT id,member_id FROM forge.workout_plans WHERE id=$1 AND branch_id=$2 FOR UPDATE",
      [context.params.id, a.branchId],
    );
    if (!plan) missing("Workout plan not found.");
    await healthMember(context, plan.member_id, true, true);
    const version = await context.db.one<{ id: string; version_no: number; published_at: Date | null }>(
      `
      SELECT id,version_no,published_at FROM forge.workout_plan_versions WHERE id=$1 AND plan_id=$2 FOR UPDATE
    `,
      [context.params.versionId, plan.id],
    );
    if (!version) missing("Workout version not found.");
    if (version.published_at) conflict("Published workout plan versions are immutable.");
    const publishedAt = new Date();
    await context.db.rows("UPDATE forge.workout_plan_versions SET published_at=$2 WHERE id=$1", [
      version.id,
      publishedAt,
    ]);
    await audit(context, "workout_plan.published", "workout_plan", plan.id, { versionNo: version.version_no });
    return { id: version.id, versionNo: version.version_no, published: true, publishedAt };
  });
}

async function grantConsent(context: Context) {
  const a = identify(context);
  if (a.role === "trainer") forbidden("Only the member may grant health consent.");
  const input = await json(context);
  const purpose = optional(input.purpose, "purpose", 64) ?? "assessments";
  const evidenceNote = string(input.evidenceNote, "evidenceNote", 500);
  return context.db.transaction(async () => {
    const m = await healthMember(context, context.params.id ?? "", false, true);
    const record = { id: id("cns"), memberId: m.id, purpose, grantedAt: new Date() };
    await insert(context.db, "consents", {
      id: record.id,
      branch_id: a.branchId,
      member_id: m.id,
      purpose,
      granted_at: record.grantedAt,
      evidence_note: evidenceNote,
      recorded_by: a.userId,
      created_at: record.grantedAt,
    });
    await audit(context, "consent.granted", "consent", record.id, { purpose });
    return created(context, `/members/${m.id}/assessments`, record);
  });
}

async function withdrawConsent(context: Context) {
  const a = identify(context);
  if (a.role === "trainer") forbidden("Only the member may withdraw health consent.");
  return context.db.transaction(async () => {
    const item = await context.db.one<{ member_id: string; id: string }>(
      "SELECT id,member_id FROM forge.consents WHERE id=$1 AND branch_id=$2",
      [context.params.id, a.branchId],
    );
    if (!item) missing("Consent not found.");
    await healthMember(context, item.member_id, false, true);
    const result = await context.db.one(
      `
      UPDATE forge.consents SET withdrawn_at=coalesce(withdrawn_at,now()) WHERE id=$1 AND branch_id=$2
      RETURNING id,withdrawn_at AS "withdrawnAt"
    `,
      [item.id, a.branchId],
    );
    await audit(context, "consent.withdrawn", "consent", item.id);
    return result;
  });
}

async function createAssessment(context: Context) {
  const a = identify(context);
  const input = await json(context);
  const measures = jsonObjectString(input.measuresJson || "{}", "measuresJson");
  const assessedOn = input.assessedOn ? day(input.assessedOn, "assessedOn") : gymDay((await branch(context)).timeZone);
  return context.db.transaction(async () => {
    const m = await healthMember(context, context.params.id ?? "", true, true);
    const consent = await context.db.one<{ id: string }>(
      `
      SELECT id FROM forge.consents WHERE branch_id=$1 AND member_id=$2 AND purpose='assessments' AND withdrawn_at IS NULL
      ORDER BY granted_at DESC,id LIMIT 1 FOR UPDATE
    `,
      [a.branchId, m.id],
    );
    if (!consent) conflict("Active assessment consent is required.", "consent-required");
    const assessmentId = id("asm");
    // Normalize through jsonb first so reads return exactly the text PostgreSQL used to return, then encrypt.
    const normalized = await context.db.one<{ text: string }>("SELECT $1::jsonb::text AS text", [measures]);
    const sealed = sealHealth(
      { measuresJson: normalized!.text, notes: optional(input.notes, "notes", 2000) },
      { branchId: m.branchId, memberId: m.id, assessmentId },
    );
    await insert(context.db, "assessments", {
      id: assessmentId,
      branch_id: a.branchId,
      member_id: m.id,
      assessed_on: assessedOn,
      assessor_user_id: a.userId,
      measures: sealed,
      notes: null,
      consent_id: consent.id,
      created_at: new Date(),
    });
    await audit(context, "assessment.created", "assessment", assessmentId, { memberId: m.id });
    return created(context, `/members/${m.id}/assessments`, {
      id: assessmentId,
      assessedOn,
      disclaimer: healthDisclaimer,
    });
  });
}

async function ownMember(context: Context, lock = false) {
  const a = identify(context);
  if (a.role !== "member" || !a.memberId) forbidden("Member portal requires a linked Member account.");
  return member(context, a.memberId, { active: true, lock });
}

/** All a member's portal lists, in one statement: $1 branch, $2 member, $3 today. At most 100 invoices, unpaid ones first to stay. */
const memberPortalSql = `SELECT coalesce(${memberAccessSql},'none') AS "accessStatus",
  coalesce((SELECT json_agg(t) FROM (${membershipsSql}) t),'[]') AS memberships,
  coalesce((SELECT json_agg(t) FROM (SELECT i.id,i.number,i.status,i.total_minor::float8 AS "totalMinor",i.currency,
      (i.total_minor-coalesce((SELECT sum(amount_minor) FROM forge.payment_allocations WHERE invoice_id=i.id),0))::float8 AS "outstandingMinor"
    FROM (SELECT * FROM forge.invoices WHERE branch_id=$1 AND member_id=$2 AND status<>'void'
      ORDER BY status='paid',issue_date DESC,id LIMIT 100) i ORDER BY i.issue_date DESC,i.id) t),'[]') AS "invoices",
  coalesce((SELECT json_agg(t) FROM (SELECT id,gym_day AS "gymDay",source FROM forge.attendance WHERE branch_id=$1 AND member_id=$2 ORDER BY checked_in_at DESC,id LIMIT 10) t),'[]') AS "recentAttendance",
  coalesce((SELECT json_agg(t) FROM (SELECT b.id,b.class_id AS "classId",c.name AS "className",c.starts_at AS "startsAt",b.status,
      c.delivery_mode AS "deliveryMode",c.meeting_url AS "meetingUrl",c.location
    FROM forge.bookings b JOIN forge.classes c ON c.id=b.class_id AND c.branch_id=b.branch_id
    WHERE b.branch_id=$1 AND b.member_id=$2 AND b.status IN ('booked','waitlisted') AND c.starts_at>=now() ORDER BY c.starts_at,b.id) t),'[]') AS "upcomingBookings",
  coalesce((SELECT json_agg(t) FROM (SELECT id,title,body FROM forge.announcements WHERE branch_id=$1 AND audience='members'
      AND publish_at<=now() AND (expires_at IS NULL OR expires_at>now()) ORDER BY publish_at DESC) t),'[]') AS "announcements"`;

type MemberPortalRow = {
  accessStatus: string;
  memberships: MembershipRow[];
  invoices: unknown[];
  recentAttendance: unknown[];
  upcomingBookings: { startsAt: string }[];
  announcements: unknown[];
};

async function memberPortal(context: Context) {
  const m = await ownMember(context);
  const b = sessionBranch(context);
  const { id, memberCode, firstName, lastName, phone, email } = m;
  const row = await context.db.one<MemberPortalRow>(memberPortalSql, [b.id, id, gymDay(b.timeZone)]);
  const { accessStatus, memberships, invoices, recentAttendance, upcomingBookings, announcements } = row!;
  return {
    member: { id, memberCode, firstName, lastName, phone, email, accessStatus, currency: b.currency },
    memberships,
    invoices,
    recentAttendance,
    // Inside JSON PostgreSQL writes times its own way; the portal's have always been like every other time of the API.
    upcomingBookings: upcomingBookings.map((booking) => ({ ...booking, startsAt: new Date(booking.startsAt) })),
    announcements,
    // The branch's IANA zone, so the portal shows class times in branch time.
    timeZone: b.timeZone,
  };
}

async function trainerPortal(context: Context) {
  const a = identify(context);
  if (a.role !== "trainer" || !a.trainerId) forbidden("Trainer portal requires a linked Trainer account.");
  const portal = await context.db.one<Record<string, unknown>>(
    `
    SELECT $2::text AS "trainerId",
      coalesce((SELECT jsonb_agg(t) FROM (SELECT m.id,m.member_code AS "memberCode",m.first_name||' '||m.last_name AS "displayName"
        FROM forge.members m JOIN forge.trainer_assignments a ON a.member_id=m.id AND a.branch_id=m.branch_id
        WHERE m.branch_id=$1 AND a.trainer_id=$2 AND a.assigned_to IS NULL AND m.status<>'anonymized' ORDER BY m.member_code) t),'[]') AS "assignedMembers",
      coalesce((SELECT jsonb_agg(t) FROM (SELECT id,name,starts_at AS "startsAt",ends_at AS "endsAt",capacity,delivery_mode AS "deliveryMode",
        meeting_url AS "meetingUrl",location,status FROM forge.classes WHERE branch_id=$1 AND trainer_id=$2 AND starts_at>=now()
        ORDER BY starts_at,id) t),'[]') AS "upcomingClasses",
      coalesce((SELECT jsonb_agg(t) FROM (SELECT id,description,due_on AS "dueOn",status,version FROM forge.maintenance_tasks
        WHERE branch_id=$1 AND assignee_user_id=$3 AND status<>'done' ORDER BY due_on,id) t),'[]') AS "maintenanceTasks",
      coalesce((SELECT jsonb_agg(t) FROM (SELECT id,title,body,audience FROM forge.announcements WHERE branch_id=$1 AND audience IN ('trainers','all_staff')
        AND publish_at<=now() AND (expires_at IS NULL OR expires_at>now()) ORDER BY publish_at DESC,id) t),'[]') AS announcements
  `,
    [a.branchId, a.trainerId, a.userId],
  );
  return { ...portal, timeZone: sessionBranch(context).timeZone };
}

export const portalRoutes: Route[] = [
  {
    method: "GET",
    path: "/members/{id}/workout-plans",
    access: "session",
    async handler(context) {
      const a = identify(context);
      const m = await healthMember(context, context.params.id ?? "");
      const items = await context.db.rows(
        `
      SELECT p.id,p.title,p.trainer_id AS "trainerId",coalesce((SELECT jsonb_agg(t ORDER BY t."versionNo") FROM
        (SELECT v.id,v.version_no AS "versionNo",v.content::text AS "contentJson",v.published_at IS NOT NULL AS published,
          v.published_at AS "publishedAt",v.created_at AS "createdAt" FROM forge.workout_plan_versions v
          WHERE v.plan_id=p.id AND (NOT $3::bool OR v.published_at IS NOT NULL)) t),'[]') AS versions
      FROM forge.workout_plans p WHERE p.branch_id=$1 AND p.member_id=$2 ORDER BY p.created_at DESC,p.id
    `,
        [m.branchId, m.id, a.role === "member"],
      );
      return { items, disclaimer: healthDisclaimer };
    },
  },
  {
    method: "POST",
    path: "/members/{id}/workout-plans",
    access: "session",
    handler: (context) => writeWorkout(context, true),
  },
  {
    method: "POST",
    path: "/workout-plans/{id}/versions",
    access: "session",
    handler: (context) => writeWorkout(context, false),
  },
  {
    method: "POST",
    path: "/workout-plans/{id}/versions/{versionId}/publish",
    access: "session",
    handler: publishWorkout,
  },
  { method: "POST", path: "/members/{id}/consents", access: "session", handler: grantConsent },
  { method: "POST", path: "/consents/{id}/withdraw", access: "session", handler: withdrawConsent },
  {
    method: "GET",
    path: "/members/{id}/assessments",
    access: "session",
    async handler(context) {
      const m = await healthMember(context, context.params.id ?? "");
      const active = await context.db.one(
        "SELECT 1 FROM forge.consents WHERE branch_id=$1 AND member_id=$2 AND purpose='assessments' AND withdrawn_at IS NULL LIMIT 1",
        [m.branchId, m.id],
      );
      const rows = await context.db.rows<{
        id: string;
        assessedOn: string;
        assessorUserId: string;
        measuresJson: string;
        notes: string | null;
        consentId: string;
      }>(
        `
      SELECT id,assessed_on AS "assessedOn",assessor_user_id AS "assessorUserId",measures::text AS "measuresJson",notes,consent_id AS "consentId"
      FROM forge.assessments WHERE branch_id=$1 AND member_id=$2 AND deleted_at IS NULL ORDER BY assessed_on DESC,id
    `,
        [m.branchId, m.id],
      );
      const items = rows.map((row) => ({
        ...row,
        ...openHealth(row.measuresJson, row.notes, { branchId: m.branchId, memberId: m.id, assessmentId: row.id }),
      }));
      // The member's consents sit on the same screen and follow the same access rule.
      const consents = await context.db.rows(
        `
      SELECT id,purpose,evidence_note AS "evidenceNote",granted_at AS "grantedAt",withdrawn_at AS "withdrawnAt"
      FROM forge.consents WHERE branch_id=$1 AND member_id=$2 ORDER BY granted_at DESC,id
    `,
        [m.branchId, m.id],
      );
      // Who looked, whose and when: never what it says. Without the row, nothing is shown.
      if (items.length > 0 && identify(context).role !== "member")
        await audit(context, "assessment.viewed", "health_record", m.id);
      return { hasActiveConsent: !!active, disclaimer: healthDisclaimer, items, consents };
    },
  },
  { method: "POST", path: "/members/{id}/assessments", access: "session", handler: createAssessment },
  {
    method: "GET",
    path: "/portal",
    access: portalRoles,
    // One start page for both portal roles: the caller's own half is filled, the other is null.
    handler: async (context) =>
      identify(context).role === "trainer"
        ? { member: null, trainer: await trainerPortal(context) }
        : { member: await memberPortal(context), trainer: null },
  },
  {
    method: "GET",
    path: "/portal/member/export",
    access: portalRoles,
    async handler(context) {
      await throttle(context, "portal-export", identify(context).userId, 10, "global");
      const m = await ownMember(context);
      await audit(context, "portal.member_exported", "member", m.id);
      return csvDownload(context, `forge-my-data-${m.memberCode}.csv`, [
        ["member_code", "first_name", "last_name", "phone", "email", "status"],
        [m.memberCode, m.firstName, m.lastName, m.phone, m.email, m.status],
      ]);
    },
  },
  {
    method: "POST",
    path: "/portal/member/deletion-request",
    access: portalRoles,
    async handler(context) {
      const a = identify(context);
      const reason = string((await json(context)).reason, "reason", 500);
      return context.db.transaction(async () => {
        const m = await ownMember(context, true);
        // F-10 (owner decision): while a request is pending, asking again returns it instead of filing another.
        const pending = await context.db.one<{ id: string }>(
          "SELECT id FROM forge.deletion_requests WHERE branch_id=$1 AND member_id=$2 AND status='pending' ORDER BY created_at,id LIMIT 1",
          [a.branchId, m.id],
        );
        if (pending) return context.respond({ id: pending.id, status: "pending" }, 200);
        const requestId = id("dsr");
        await insert(context.db, "deletion_requests", {
          id: requestId,
          branch_id: a.branchId,
          member_id: m.id,
          requested_by_user_id: a.userId,
          reason,
          status: "pending",
          created_at: new Date(),
        });
        await audit(context, "member.deletion_requested", "member", m.id);
        return created(context, "/portal", { id: requestId, status: "pending" });
      });
    },
  },
];
