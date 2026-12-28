import { memberStatusFilters, memberStatusFilterSql, memberStatusSql } from "./member-status";
import { branch, type Branch, sessionBranch } from "../services/branches";
import { syncMemberDoorAccess } from "../services/door-access";
import { member, normalizePhone, optionalEmail, type Member } from "../services/member-records";
import { desk, management, staff } from "../domain/access";
import { choice, limit, queryKeys, json, optional, string, type Data } from "../api/input";
import { ilikePattern } from "../api/pagination";
import { audit } from "../services/audit";
import { conflict, forbidden, invalid, missing, Problem } from "../domain/problem";
import { created, etag, identify, matchVersion, type Context, type Route } from "../api/context";
import { gymDay } from "../domain/dates";
import { id, safeEqual, signature } from "../platform/crypto";
import { insert } from "../platform/postgres";
import { idempotent } from "../services/idempotency";
import { messagingConsent } from "../services/messaging-consent";
import { personDetails, readPersonDetails, savePersonDetails } from "../services/person-details";
import { listSuspensions } from "../services/suspensions";
import { apiPrefix } from "../api/paths";

function cursorData(context: Context, filter: string): { after: string | null; highWater: string } {
  const value = context.query.get("cursor");
  if (!value) return { after: null, highWater: new Date().toISOString() };
  try {
    const [payload, signed, extra] = value.split(".");
    if (!payload || !signed || extra || value.length > 1400 || !safeEqual(signed, signature(payload)))
      throw new Error();
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (
      data.branch !== identify(context).branchId ||
      data.filter !== filter ||
      typeof data.after !== "string" ||
      !Number.isFinite(Date.parse(data.highWater))
    )
      throw new Error();
    return { after: data.after, highWater: data.highWater };
  } catch {
    throw new Problem(400, "validation-error", "Malformed or filter-mismatched pagination cursor.");
  }
}

async function listMembers(context: Context) {
  queryKeys(context, ["q", "status", "trainerId", "renewalDue", "cursor", "limit"]);
  const b = sessionBranch(context);
  const a = identify(context);
  const q = ilikePattern(context.query.get("q"));
  const rawStatus = context.query.get("status")?.trim() || null;
  const status = rawStatus ? choice(rawStatus.toLowerCase(), "status", memberStatusFilters) : null;
  const rawTrainer = context.query.get("trainerId")?.trim() || null;
  if (rawTrainer && rawTrainer.length > 64) invalid("trainerId is too long.");
  const trainerId = rawTrainer;
  const renewal = context.query.get("renewalDue")?.toLowerCase() === "true";
  const pageSize = limit(context);
  const filter = JSON.stringify([q, status, trainerId, renewal, a.role, a.trainerId]);
  const { after, highWater } = cursorData(context, filter);
  const today = gymDay(b.timeZone);
  // WF-04: members marked inactive show up in a search or under their own filter, not in the everyday list.
  // Trainers do not see contact details, so their search must also match on name and code alone. search_text starts with
  // those and adds phone and email, so it stays the indexed filter for every role.
  // The page is picked first; the status, end date, trainer and balance are worked out for its members only.
  // The end date is that of the running or frozen plan, else of the upcoming one, else of the last that ended.
  const listed = status ? memberStatusFilterSql[status] : "(m.status<>'inactive' OR $2::text IS NOT NULL)";
  const items = await context.db.rows<{ id: string }>(
    `
    SELECT m.id,m.member_code AS "memberCode",m.first_name||' '||m.last_name AS "displayName",
      CASE WHEN $6::bool THEN NULL ELSE m.phone END AS phone,${memberStatusSql} AS "accessStatus",m.version,
      (SELECT s.end_date::text FROM forge.memberships s WHERE s.branch_id=$1 AND s.member_id=m.id AND s.status<>'cancelled'
        ORDER BY CASE WHEN s.status IN ('active','frozen') THEN 0 WHEN s.status='scheduled' THEN 1 ELSE 2 END,s.end_date DESC
        LIMIT 1) AS "membershipEndsOn",
      (SELECT t.name FROM forge.trainer_assignments ta JOIN forge.trainers t ON t.id=ta.trainer_id AND t.branch_id=ta.branch_id
        WHERE ta.branch_id=$1 AND ta.member_id=m.id AND ta.assigned_to IS NULL) AS "trainerName",
      CASE WHEN NOT $6::bool THEN
        ((SELECT coalesce(sum(i.total_minor),0) FROM forge.invoices i
            WHERE i.branch_id=$1 AND i.member_id=m.id AND i.status<>'void')
          -(SELECT coalesce(sum(a.amount_minor),0) FROM forge.invoices i JOIN forge.payment_allocations a ON a.invoice_id=i.id
            WHERE i.branch_id=$1 AND i.member_id=m.id AND i.status<>'void'))::float8 END AS "outstandingMinor"
    FROM (SELECT m.id,m.member_code,m.first_name,m.last_name,m.phone,m.status,m.version FROM forge.members m
    WHERE m.branch_id=$1 AND m.status<>'anonymized' AND ${listed}
      AND ($2::text IS NULL OR (m.search_text ILIKE $2
        AND (NOT $6::bool OR (m.first_name||' '||m.last_name||' '||m.member_code) ILIKE $2)))
      AND ($4::text IS NULL OR m.id>$4) AND m.created_at<=$5
      AND (NOT $6::bool OR EXISTS (SELECT 1 FROM forge.trainer_assignments t
        WHERE t.branch_id=$1 AND t.member_id=m.id AND t.assigned_to IS NULL AND t.trainer_id=$7))
      AND ($8::text IS NULL OR EXISTS (SELECT 1 FROM forge.trainer_assignments t
        WHERE t.branch_id=$1 AND t.member_id=m.id AND t.assigned_to IS NULL AND t.trainer_id=$8))
      AND (NOT $9::bool OR EXISTS (SELECT 1 FROM (
          SELECT s.id,s.end_date FROM forge.memberships s WHERE s.member_id=m.id AND s.branch_id=$1
            AND s.status IN ('active','expired') AND s.cancel_effective_date IS NULL
          ORDER BY s.end_date DESC,s.id LIMIT 1
        ) renewal WHERE abs(renewal.end_date-$3)<=coalesce((SELECT (value->>'renewalWindowDays')::int FROM forge.settings WHERE branch_id=$1 AND key='policies'),14) AND NOT EXISTS
          (SELECT 1 FROM forge.memberships next WHERE next.previous_membership_id=renewal.id)))
    ORDER BY m.id LIMIT $10) m
    ORDER BY m.id
  `,
    [b.id, q, today, after, highWater, a.role === "trainer", a.trainerId, trainerId, renewal, pageSize + 1],
  );
  const more = items.length > pageSize;
  if (more) items.pop();
  const last = items.at(-1);
  const next =
    more && last
      ? Buffer.from(JSON.stringify({ branch: b.id, filter, after: last.id, highWater })).toString("base64url")
      : null;
  return { items, nextCursor: next && `${next}.${signature(next)}` };
}

async function phoneConflict(
  context: Context,
  branchId: string,
  phone: string | null,
  override: boolean,
  except?: string,
) {
  if (!phone || override) return;
  await context.db.rows("SELECT pg_advisory_xact_lock(hashtext($1))", [`phone:${branchId}:${phone}`]);
  const duplicate = await context.db.one<{ member_code: string }>(
    `
    SELECT member_code FROM forge.members WHERE branch_id=$1 AND phone=$2 AND status<>'anonymized'
      AND ($3::text IS NULL OR id<>$3) LIMIT 1
  `,
    [branchId, phone, except ?? null],
  );
  if (duplicate) conflict(`Phone already belongs to member ${duplicate.member_code}.`, "duplicate-phone");
}

function memberDetails(input: Data, b: Branch) {
  return readPersonDetails(input.details, gymDay(b.timeZone), (value) => normalizePhone(value, b.defaultCountryCode));
}

export async function createMemberRecord(context: Context, input: Data) {
  const a = identify(context);
  const b = await branch(context);
  const firstName = string(input.firstName, "firstName", 120);
  const lastName = string(input.lastName, "lastName", 120);
  const phone = normalizePhone(input.phone, b.defaultCountryCode);
  if (!phone) invalid("Mobile number is required.");
  const email = optionalEmail(input.email);
  if (!email) invalid("Email is required.");
  const allowDuplicatePhone = input.allowDuplicatePhone === true;
  const duplicatePhoneReason = optional(input.duplicatePhoneReason, "duplicatePhoneReason", 300);
  if (allowDuplicatePhone && a.role !== "owner") forbidden("Only Owners may override duplicate phone checks.");
  if (allowDuplicatePhone && !duplicatePhoneReason)
    invalid("duplicatePhoneReason is required when allowing a duplicate.");
  await phoneConflict(context, b.id, phone, allowDuplicatePhone);
  const sequence = await context.db.one<{ last_number: number }>(
    `
    INSERT INTO forge.member_sequences (branch_id,last_number) VALUES ('*',1)
    ON CONFLICT (branch_id) DO UPDATE SET last_number=member_sequences.last_number+1 RETURNING last_number
  `,
    [],
  );
  if (!sequence) throw new Error("Member sequence was not allocated");
  const record = {
    id: id("mem"),
    memberCode: `M-${String(sequence.last_number).padStart(6, "0")}`,
    firstName,
    lastName,
    phone,
    email,
    notes: optional(input.notes, "notes", 2000),
    status: "active",
    version: 1,
  };
  await insert(context.db, "members", {
    id: record.id,
    branch_id: b.id,
    member_code: record.memberCode,
    first_name: firstName,
    last_name: lastName,
    phone,
    email: record.email,
    notes: record.notes,
    allow_duplicate_phone: allowDuplicatePhone,
    duplicate_phone_reason: duplicatePhoneReason,
    legacy_reference: optional(input.legacyReference, "legacyReference", 120),
    status: record.status,
    version: record.version,
    created_at: new Date(),
  });
  await savePersonDetails(context, "members", record.id, memberDetails(input, b));
  await audit(context, "member.created", "member", record.id, { memberCode: record.memberCode });
  return record;
}

/**
 * WF-04: marks a member who has left inactive, or brings them back. Their records stay; they leave the everyday lists
 * and reminders until they take a plan again. Not while a plan is running: that is cancelled first, with its reason.
 */
async function setMemberStatus(context: Context, b: Branch, m: Member, raw: unknown) {
  const status = choice(raw, "status", ["active", "inactive"] as const);
  if (!(management as readonly string[]).includes(identify(context).role))
    forbidden("Only Owners and Managers can change a member's status.");
  if (status === m.status) return status;
  if (status === "inactive") {
    await context.db.rows("SELECT forge.reconcile_member($1,$2,$3,$4)", [b.id, m.id, gymDay(b.timeZone), b.timeZone]);
    if (
      await context.db.one(
        "SELECT 1 FROM forge.memberships WHERE branch_id=$1 AND member_id=$2 AND status IN ('active','frozen','scheduled') LIMIT 1",
        [b.id, m.id],
      )
    )
      conflict("Cancel the member's membership before marking them inactive.", "membership-active");
  }
  await context.db.rows("UPDATE forge.members SET status=$2 WHERE id=$1", [m.id, status]);
  await audit(context, status === "inactive" ? "member.deactivated" : "member.reactivated", "member", m.id);
  return status;
}

async function patchMember(context: Context) {
  queryKeys(context, []);
  const input = await json(context);
  const b = await branch(context);
  const a = identify(context);
  const out = await context.db.transaction(async () => {
    const m = await member(context, context.params.id, { lock: true, active: true });
    matchVersion(context, m.version);
    const firstName = input.firstName === undefined ? m.firstName : string(input.firstName, "firstName", 120);
    const lastName = input.lastName === undefined ? m.lastName : string(input.lastName, "lastName", 120);
    const phone = input.phone === undefined ? m.phone : normalizePhone(input.phone, b.defaultCountryCode);
    if (input.phone !== undefined && !phone) invalid("Mobile number is required.");
    const email = input.email === undefined ? m.email : optionalEmail(input.email);
    if (input.email !== undefined && !email) invalid("Email is required.");
    const notes = input.notes === undefined ? m.notes : optional(input.notes, "notes", 2000);
    const override =
      input.allowDuplicatePhone === undefined ? m.allowDuplicatePhone : input.allowDuplicatePhone === true;
    const reason = !override
      ? null
      : input.duplicatePhoneReason === undefined
        ? m.duplicatePhoneReason
        : optional(input.duplicatePhoneReason, "duplicatePhoneReason", 300);
    if (input.allowDuplicatePhone === true && a.role !== "owner")
      forbidden("Only Owners may override duplicate phone checks.");
    if (override && !reason) invalid("duplicatePhoneReason is required when allowing a duplicate.");
    if (phone !== m.phone || override !== m.allowDuplicatePhone)
      await phoneConflict(context, b.id, phone, override, m.id);
    await context.db.rows(
      `
      UPDATE forge.members SET first_name=$2,last_name=$3,phone=$4,email=$5,notes=$6,
        allow_duplicate_phone=$7,duplicate_phone_reason=$8,version=version+1 WHERE id=$1
    `,
      [m.id, firstName, lastName, phone, email, notes, override, reason],
    );
    await savePersonDetails(context, "members", m.id, memberDetails(input, b));
    await audit(context, "member.updated", "member", m.id);
    const status = input.status == null ? m.status : await setMemberStatus(context, b, m, input.status);
    if (input.trainerId !== undefined)
      await assignTrainer(context, m.id, string(input.trainerId, "trainerId", 64), gymDay(b.timeZone));
    etag(context, m.version + 1);
    return {
      nameChanged: firstName !== m.firstName || lastName !== m.lastName,
      body: {
        id: m.id,
        memberCode: m.memberCode,
        firstName,
        lastName,
        phone,
        email,
        notes,
        status,
        allowDuplicatePhone: override,
        duplicatePhoneReason: reason,
        version: m.version + 1,
      },
    };
  });
  if (out.nameChanged) await syncMemberDoorAccess(context, out.body.id);
  return out.body;
}

/** `autoRenew` is read through `to_jsonb`, like the invoice profile: false where the column is not there yet. */
export type MembershipRow = {
  id: string;
  status: string;
  startDate: string;
  endDate: string;
  planName: string;
  versionNo: number;
  priceMinor: number;
  currency: string;
  cancelEffectiveDate: string | null;
  autoRenew: boolean;
  freeze: { status: string; startDate: string; plannedResumeDate: string } | null;
};

/** The memberships of member $2 of branch $1, newest first. */
export const membershipsSql = `
    SELECT s.id,s.status,s.start_date AS "startDate",s.end_date AS "endDate",
      p.name AS "planName",v.version_no AS "versionNo",s.price_minor::float8 AS "priceMinor",
      s.currency,s.cancel_effective_date AS "cancelEffectiveDate",
      coalesce((to_jsonb(s)->>'auto_renew')::bool,false) AS "autoRenew",
      (SELECT jsonb_build_object('status',f.status,'startDate',f.start_date,'plannedResumeDate',f.planned_resume_date)
        FROM forge.freezes f WHERE f.membership_id=s.id AND f.branch_id=s.branch_id AND f.status IN ('active','scheduled')
        ORDER BY f.status LIMIT 1) AS freeze
    FROM forge.memberships s
    JOIN forge.plan_versions v ON v.id=s.plan_version_id
    JOIN forge.plans p ON p.id=v.plan_id
    WHERE s.branch_id=$1 AND s.member_id=$2 ORDER BY s.start_date DESC,s.id
  `;

export function membershipRows(context: Context, m: Pick<Member, "branchId" | "id">) {
  return context.db.rows<MembershipRow>(membershipsSql, [m.branchId, m.id]);
}

async function getMember(context: Context) {
  queryKeys(context, []);
  const m = await member(context);
  const b = await branch(context);
  const values = [b.id, m.id];
  const results = await context.db.one(
    `
    SELECT
      ((SELECT coalesce(sum(total_minor),0) FROM forge.invoices WHERE branch_id=$1 AND member_id=$2 AND status<>'void')
        -(SELECT coalesce(sum(a.amount_minor),0) FROM forge.payment_allocations a JOIN forge.invoices i ON i.id=a.invoice_id
          WHERE i.branch_id=$1 AND i.member_id=$2 AND i.status<>'void'))::float8 AS "outstandingMinor",
      ((SELECT coalesce(sum(amount_minor),0) FROM forge.payments WHERE branch_id=$1 AND member_id=$2)
        -(SELECT coalesce(sum(a.amount_minor),0) FROM forge.payment_allocations a JOIN forge.payments p ON p.id=a.payment_id WHERE p.branch_id=$1 AND p.member_id=$2)
        -(SELECT coalesce(sum(r.amount_minor),0) FROM forge.refunds r JOIN forge.payments p ON p.id=r.payment_id WHERE p.branch_id=$1 AND p.member_id=$2))::float8 AS "unallocatedMinor",
      CASE WHEN $4='inactive' THEN 'inactive' ELSE forge.member_access_status($1,$2,$3) END AS "accessStatus",
      coalesce((SELECT jsonb_agg(r ORDER BY r."checkedInAt" DESC) FROM
        (SELECT id,checked_in_at AS "checkedInAt",gym_day AS "gymDay",source FROM forge.attendance
          WHERE branch_id=$1 AND member_id=$2 ORDER BY checked_in_at DESC,id LIMIT 10) r),'[]') AS "recentAttendance",
      coalesce((SELECT jsonb_agg(r ORDER BY r."assignedFrom" DESC) FROM
        (SELECT ta.id,ta.trainer_id AS "trainerId",t.name AS "trainerName",ta.assigned_from AS "assignedFrom",ta.assigned_to AS "assignedTo"
          FROM forge.trainer_assignments ta
          LEFT JOIN forge.trainers t ON t.id=ta.trainer_id AND t.branch_id=ta.branch_id
          WHERE ta.branch_id=$1 AND ta.member_id=$2
          ORDER BY ta.assigned_from DESC,ta.id DESC LIMIT 25) r),'[]') AS "trainerHistory",
      coalesce((SELECT jsonb_agg(r ORDER BY r."startsAt") FROM
        (SELECT b.id,b.class_id AS "classId",c.name AS "className",c.starts_at AS "startsAt",b.status,b.waitlist_seq AS "waitlistSeq"
          FROM forge.bookings b JOIN forge.classes c ON c.id=b.class_id
          WHERE b.branch_id=$1 AND b.member_id=$2 AND b.status IN ('booked','waitlisted') AND c.starts_at>=now()
          ORDER BY c.starts_at ASC,b.id ASC LIMIT 25) r),'[]') AS "upcomingBookings"
  `,
    [...values, gymDay(b.timeZone), m.status],
  );
  const {
    id: memberId,
    memberCode,
    firstName,
    lastName,
    phone,
    email,
    notes,
    details,
    status,
    version,
    allowDuplicatePhone,
    duplicatePhoneReason,
    createdAt,
  } = m;
  const actor = identify(context);
  const { outstandingMinor, unallocatedMinor, ...nonFinancialResults } = (results ?? {}) as Record<string, unknown>;
  const safeFinancials = actor.role === "trainer" ? {} : { outstandingMinor, unallocatedMinor };
  // Owner decision Q-2: trainers do not see a member's contact details or profile notes. The reason for a shared phone
  // names whose phone it is, so it counts as one.
  const contact =
    actor.role === "trainer"
      ? { phone: null, email: null, notes: null, details: null, duplicatePhoneReason: null }
      : { phone, email, notes, details: personDetails(details), duplicatePhoneReason };
  // Suspensions are for the desk; a trainer gets null.
  const suspensions = actor.role === "trainer" ? null : await listSuspensions(context, b.id, m.id);
  const consent = await messagingConsent(context, b.id, m.id);
  etag(context, version);
  return {
    id: memberId,
    memberCode,
    firstName,
    lastName,
    ...contact,
    status,
    version,
    allowDuplicatePhone,
    createdAt,
    ...nonFinancialResults,
    ...safeFinancials,
    suspensions,
    messagingConsent: consent,
    currency: b.currency,
    memberships:
      actor.role === "trainer"
        ? (await membershipRows(context, m)).map((row) => ({ ...row, priceMinor: undefined }))
        : await membershipRows(context, m),
  };
}

export async function assignTrainer(context: Context, memberId: string, trainerId: string, today: string) {
  const a = identify(context);
  const trainer = await context.db.one<{ status: string }>(
    "SELECT status FROM forge.trainers WHERE id=$1 AND branch_id=$2 FOR SHARE",
    [trainerId, a.branchId],
  );
  if (!trainer) missing("Trainer not found.");
  if (trainer.status !== "active") invalid("Inactive trainers cannot be assigned.");
  await context.db.rows(
    "UPDATE forge.trainer_assignments SET assigned_to=$3 WHERE branch_id=$1 AND member_id=$2 AND assigned_to IS NULL",
    [a.branchId, memberId, today],
  );
  const assignmentId = id("ta");
  await insert(context.db, "trainer_assignments", {
    id: assignmentId,
    branch_id: a.branchId,
    member_id: memberId,
    trainer_id: trainerId,
    assigned_from: today,
    assigned_by: a.userId,
    created_at: new Date(),
  });
  await audit(context, "trainer.assigned", "member", memberId, { trainerId });
  return { id: assignmentId, trainerId, assignedFrom: today };
}

export const memberRoutes: Route[] = [
  { method: "GET", path: "/members", access: staff, handler: listMembers },
  {
    method: "POST",
    path: "/members",
    access: desk,
    async handler(context) {
      const input = await json(context);
      // F-20: with an Idempotency-Key a retried submit replays the first response instead of creating a second
      // member. Without one the route behaves as before, so older callers keep working.
      if (context.request.headers.get("Idempotency-Key") === null) {
        return context.db.transaction(async () => {
          const result = await createMemberRecord(context, input);
          etag(context, result.version);
          return created(context, `/members/${result.id}`, result);
        });
      }
      const response = await idempotent(context, input, async () => {
        const result = await createMemberRecord(context, input);
        return { status: 201, location: `/members/${result.id}`, body: result };
      });
      const body = (await response.clone().json()) as { id: string; version: number };
      response.headers.set("ETag", `"${body.version}"`);
      response.headers.set("Location", `${apiPrefix}/members/${body.id}`);
      return response;
    },
  },
  { method: "GET", path: "/members/{id}", access: staff, handler: getMember },
  { method: "PATCH", path: "/members/{id}", access: desk, handler: patchMember },
  {
    method: "GET",
    path: "/members/{id}/history",
    access: desk,
    async handler(context) {
      queryKeys(context, []);
      const m = await member(context);
      const events = await context.db.rows(
        `
      SELECT e.id,e.membership_id AS "membershipId",e.type,e.occurred_on AS "occurredOn",e.payload::text AS "payloadJson"
      FROM forge.membership_events e JOIN forge.memberships s ON s.id=e.membership_id
      WHERE e.branch_id=$1 AND s.member_id=$2 ORDER BY e.created_at DESC,e.id LIMIT 200
    `,
        [m.branchId, m.id],
      );
      return { memberships: await membershipRows(context, m), events };
    },
  },
];
