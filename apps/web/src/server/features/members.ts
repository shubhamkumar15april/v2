import { csvDownload } from "../api/csv";
import {
  getCountries,
  getCountryCallingCode,
  parsePhoneNumberFromString,
  type CountryCode,
} from "libphonenumber-js/max";
import { memberStatusFilters, memberStatusFilterSql, memberStatusSql } from "./member-status";
import { branch, type Branch } from "./branches";
import { deleteBiometricMappingsBestEffort, syncMemberBiometricsBestEffort } from "./biometrics";
import { verifyOwnerStepUp } from "./identity/mfa";
import { throttle } from "./identity/credentials";
import { desk, management, owners, staff } from "../domain/access";
import { choice, limit, queryKeys, json, optional, string, type Data } from "../api/input";
import { decodeKeysetCursor, finalizeKeysetPage, ilikePattern } from "../api/pagination";
import { authAdmin } from "../platform/supabase-auth";
import { audit } from "../services/audit";
import { conflict, forbidden, invalid, missing, Problem } from "../api/problem";
import { created, etag, identify, matchVersion, type Context, type Route } from "../api/context";
import { gymDay } from "../domain/dates";
import { id, safeEqual, signature } from "../platform/crypto";
import { insert } from "../platform/postgres";
import { idempotent } from "../services/idempotency";
import { messagingConsent } from "../services/messaging-consent";
import {
  clearPersonDetails,
  personDetails,
  readPersonDetails,
  savePersonDetails,
  type PersonDetails,
} from "../services/person-details";
import { listSuspensions } from "../services/suspensions";
import { apiPrefix } from "../api/paths";

type Member = {
  id: string;
  firstName: string;
  lastName: string;
  memberCode: string;
  branchId: string;
  phone: string | null;
  email: string | null;
  notes: string | null;
  status: string;
  version: number;
  createdAt: Date;
  allowDuplicatePhone: boolean;
  duplicatePhoneReason: string | null;
  /** Null while the database is still waiting for the column. */
  details: PersonDetails | null;
};
const memberFields = `m.id,m.branch_id AS "branchId",m.member_code AS "memberCode",m.first_name AS "firstName",
  m.last_name AS "lastName",m.phone,m.email,m.notes,m.status,m.version,m.created_at AS "createdAt",
  m.allow_duplicate_phone AS "allowDuplicatePhone",m.duplicate_phone_reason AS "duplicatePhoneReason",
  to_jsonb(m)->'details' AS details`;

export function optionalEmail(raw: unknown): string | null {
  if (typeof raw === "string" && raw.trim() === "") return null;
  const value = optional(raw, "email", 320);
  if (!value) return null;
  const lower = value.toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lower)) invalid("Enter a valid email address.");
  return lower;
}

const callingRegions = new Map<string, CountryCode>([
  ["1", "US"],
  ["7", "RU"],
  ["44", "GB"],
  ["61", "AU"],
]);
export function normalizePhone(raw: unknown, defaultCountryCode: string): string | null {
  const value = optional(raw, "phone", 80);
  if (!value) return null;
  const callCode = defaultCountryCode.replace(/^\+/, "");
  const region =
    callingRegions.get(callCode) ?? getCountries().find((item) => getCountryCallingCode(item) === callCode) ?? "IN";
  const parsed = parsePhoneNumberFromString(value, { defaultCountry: region, extract: false });
  if (!parsed?.isValid()) invalid("Phone number is not valid.");
  return parsed.number;
}

export async function member(
  context: Context,
  memberId = context.params.id,
  options: { lock?: boolean; active?: boolean } = {},
): Promise<Member> {
  const a = identify(context);
  const result = await context.db.one<Member>(
    `
    SELECT ${memberFields} FROM forge.members m WHERE m.id=$1 AND m.branch_id=$2
      AND (NOT $3::bool OR EXISTS (SELECT 1 FROM forge.trainer_assignments t
        WHERE t.member_id=m.id AND t.branch_id=m.branch_id AND t.trainer_id=$4 AND t.assigned_to IS NULL))
    ${options.lock ? "FOR UPDATE OF m" : ""}
  `,
    [memberId, a.branchId, a.role === "trainer", a.trainerId],
  );
  if (!result || (options.active && result.status === "anonymized")) missing("Member not found.");
  return result;
}

export async function memberAccess(
  context: Context,
  memberId: string,
  today: string,
  branchId = identify(context).branchId,
): Promise<string> {
  const result = await context.db.one<{ status: string }>("SELECT forge.member_access_status($1,$2,$3) AS status", [
    branchId,
    memberId,
    today,
  ]);
  return result?.status ?? "none";
}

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
  const b = await branch(context);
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
  // The page is picked first and the status worked out for its members only.
  const listed = status ? memberStatusFilterSql[status] : "(m.status<>'inactive' OR $2::text IS NOT NULL)";
  const items = await context.db.rows<{ id: string }>(
    `
    SELECT m.id,m.member_code AS "memberCode",m.first_name||' '||m.last_name AS "displayName",
      CASE WHEN $6::bool THEN NULL ELSE m.phone END AS phone,${memberStatusSql} AS "accessStatus",m.version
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
  if (out.nameChanged) await syncMemberBiometricsBestEffort(context, out.body.id);
  return out.body;
}

/** `autoRenew` is read through `to_jsonb`, like the invoice profile: false where the column is not there yet. */
export function membershipRows(context: Context, m: Pick<Member, "branchId" | "id">) {
  return context.db.rows<{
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
  }>(
    `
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
  `,
    [m.branchId, m.id],
  );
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
  // Owner decision Q-2: trainers do not see a member's contact details or profile notes.
  const contact =
    actor.role === "trainer"
      ? { phone: null, email: null, notes: null, details: null }
      : { phone, email, notes, details: personDetails(details) };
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
    duplicatePhoneReason,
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

async function exportMember(context: Context) {
  queryKeys(context, ["format"]);
  const m = await member(context);
  const format = choice((context.query.get("format") ?? "json").toLowerCase(), "format", ["json", "csv"]);
  await throttle(context, "member-export", identify(context).userId, 10, "global");
  const memberships = await membershipRows(context, m);
  const invoices = await context.db.rows<{
    id: string;
    number: string;
    status: string;
    totalMinor: number;
    currency: string;
    issueDate: string;
  }>(
    `
    SELECT id,number,status,total_minor::float8 AS "totalMinor",currency,issue_date AS "issueDate"
    FROM forge.invoices WHERE branch_id=$1 AND member_id=$2 ORDER BY issue_date,id
  `,
    [m.branchId, m.id],
  );
  const attendance = await context.db.rows<{ id: string; gymDay: string; source: string }>(
    'SELECT id,gym_day AS "gymDay",source FROM forge.attendance WHERE branch_id=$1 AND member_id=$2 ORDER BY gym_day,id',
    [m.branchId, m.id],
  );
  await audit(context, "member.exported", "member", m.id, {
    format,
    rowCount: memberships.length + invoices.length + attendance.length,
  });
  if (format === "csv") {
    function* rows() {
      yield ["Category", "Id", "Detail", "Date"];
      yield ["Member", m.memberCode, `${m.firstName} ${m.lastName}`, m.createdAt];
      for (const item of memberships) yield ["Membership", item.id, item.status, `${item.startDate}..${item.endDate}`];
      for (const item of invoices)
        yield ["Invoice", item.number, `${item.totalMinor} ${item.currency} (${item.status})`, item.issueDate];
      for (const item of attendance) yield ["Attendance", item.id, item.source, item.gymDay];
    }
    return csvDownload(context, `member-${m.memberCode}.csv`, rows());
  }
  const { id: memberId, memberCode, firstName, lastName, phone, email, details, status } = m;
  return {
    exportedAt: new Date(),
    member: { id: memberId, memberCode, firstName, lastName, phone, email, details: personDetails(details), status },
    memberships,
    invoices: invoices.map(({ id, number, status, totalMinor, currency }) => ({
      id,
      number,
      status,
      totalMinor,
      currency,
    })),
    attendance,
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

async function anonymize(context: Context) {
  const a = identify(context);
  const input = await json(context);
  string(input.reason, "reason", 500);
  await verifyOwnerStepUp(context, input, "member.anonymize");
  const result = await context.db.transaction(async () => {
    const m = await member(context, context.params.id, { lock: true });
    if (m.status === "anonymized") {
      const pending = await context.db.one("SELECT 1 FROM forge.auth_erasure_tasks WHERE member_id=$1", [m.id]);
      if (!pending) conflict("Member is already anonymized.");
      return m;
    }
    if (
      await context.db.one("SELECT 1 FROM forge.legal_holds WHERE branch_id=$1 AND member_id=$2 AND active LIMIT 1", [
        a.branchId,
        m.id,
      ])
    ) {
      conflict("Cannot anonymize a member with an active legal hold.", "legal-hold-active");
    }
    await context.db.rows(
      `
      UPDATE forge.members SET first_name='Anonymized',last_name='Member',phone=NULL,email=NULL,notes=NULL,
        legacy_reference=NULL,allow_duplicate_phone=false,duplicate_phone_reason=NULL,
        status='anonymized',anonymized_at=now(),version=version+1 WHERE id=$1
    `,
      [m.id],
    );
    await context.db.rows(
      `
      UPDATE forge.leads SET first_name='Anonymized',last_name='Lead',phone='',email=NULL,lost_reason=NULL
      WHERE branch_id=$1 AND converted_member_id=$2
    `,
      [a.branchId, m.id],
    );
    await clearPersonDetails(context, a.branchId, m.id);
    const linked = await context.db.rows<{ id: string; auth_user_id: string | null }>(
      `
      UPDATE forge.users SET status='disabled',email='anonymized+'||id||'@anonymized.invalid',
        display_name='Anonymized Member',auth_change_pending=true,version=version+1 WHERE member_id=$1 RETURNING id,auth_user_id
    `,
      [m.id],
    );
    for (const account of linked) {
      await context.db.rows(
        "UPDATE forge.sessions SET revoked_at=now(),revoke_reason='member_anonymized' WHERE user_id=$1 AND revoked_at IS NULL",
        [account.id],
      );
      if (account.auth_user_id)
        await context.db.rows(
          `
        INSERT INTO forge.auth_erasure_tasks (auth_user_id,member_id) VALUES ($1,$2) ON CONFLICT DO NOTHING
      `,
          [account.auth_user_id, m.id],
        );
    }
    await context.db.rows(
      `
      UPDATE forge.deletion_requests SET status='approved',reviewed_by_user_id=$2,reviewed_at=now()
      WHERE member_id=$1 AND branch_id=$3 AND status='pending'
    `,
      [m.id, a.userId, a.branchId],
    );
    await context.db.rows(
      "UPDATE forge.export_artifacts SET snapshot=NULL,deleted_at=now() WHERE branch_id=$1 AND member_id=$2 AND deleted_at IS NULL",
      [a.branchId, m.id],
    );
    await insert(context.db, "privacy_action_tombstones", {
      id: id("pat"),
      branch_id: a.branchId,
      target_type: "member",
      target_id: m.id,
      action_type: "anonymize_member",
      effective_at: new Date(),
      reason_code: "owner_approved",
      created_by: a.userId,
      created_at: new Date(),
    });
    await audit(context, "member.anonymized", "member", m.id, { memberId: m.id });
    return m;
  });
  const tasks = await context.db.rows<{ auth_user_id: string }>(
    "SELECT auth_user_id FROM forge.auth_erasure_tasks WHERE member_id=$1",
    [result.id],
  );
  for (const task of tasks) {
    const deleted = await authAdmin().deleteUser(task.auth_user_id);
    if (deleted.error && deleted.error.status !== 404) {
      throw new Problem(
        503,
        "auth-unavailable",
        "The Forge record was anonymized. Retry to finish removing the Supabase identity.",
      );
    }
    await context.db.rows("DELETE FROM forge.auth_erasure_tasks WHERE auth_user_id=$1 AND member_id=$2", [
      task.auth_user_id,
      result.id,
    ]);
  }
  await syncMemberBiometricsBestEffort(context, result.id);
  return { id: result.id, status: "anonymized", memberCode: result.memberCode };
}

type DeleteChecksRow = {
  hasLegalHold: boolean;
  activeMembershipCount: number;
  membershipCount: number;
  nonVoidInvoiceCount: number;
  invoiceCount: number;
  outstandingMinor: number;
  paymentCount: number;
  refundCount: number;
  attendanceCount: number;
  biometricMappingCount: number;
  hasLinkedPortalAccount: boolean;
  ownerMfaEnabled: boolean;
};

async function evaluateDeleteChecks(context: Context, branchId: string, memberId: string, actorUserId: string) {
  const checks = await context.db.one<DeleteChecksRow>(
    `
    SELECT
      EXISTS(SELECT 1 FROM forge.legal_holds WHERE branch_id=$1 AND member_id=$2 AND active) AS "hasLegalHold",
      (SELECT count(*)::int FROM forge.memberships WHERE branch_id=$1 AND member_id=$2 AND status IN ('active','frozen','scheduled')) AS "activeMembershipCount",
      (SELECT count(*)::int FROM forge.memberships WHERE branch_id=$1 AND member_id=$2) AS "membershipCount",
      (SELECT count(*)::int FROM forge.invoices WHERE branch_id=$1 AND member_id=$2 AND status<>'void') AS "nonVoidInvoiceCount",
      (SELECT count(*)::int FROM forge.invoices WHERE branch_id=$1 AND member_id=$2) AS "invoiceCount",
      ((SELECT coalesce(sum(total_minor),0) FROM forge.invoices WHERE branch_id=$1 AND member_id=$2 AND status<>'void')
        -(SELECT coalesce(sum(al.amount_minor),0) FROM forge.payment_allocations al JOIN forge.invoices i ON i.id=al.invoice_id
          WHERE i.branch_id=$1 AND i.member_id=$2 AND i.status<>'void'))::float8 AS "outstandingMinor",
      (SELECT count(*)::int FROM forge.payments WHERE branch_id=$1 AND member_id=$2) AS "paymentCount",
      (SELECT count(*)::int FROM forge.refunds r JOIN forge.payments p ON p.id=r.payment_id WHERE p.branch_id=$1 AND p.member_id=$2) AS "refundCount",
      (SELECT count(*)::int FROM forge.attendance WHERE branch_id=$1 AND member_id=$2) AS "attendanceCount",
      (SELECT count(*)::int FROM forge.biometric_member_mappings WHERE branch_id=$1 AND member_id=$2) AS "biometricMappingCount",
      EXISTS(SELECT 1 FROM forge.users WHERE member_id=$2) AS "hasLinkedPortalAccount",
      coalesce((SELECT mfa_enabled FROM forge.users WHERE id=$3), false) AS "ownerMfaEnabled"
  `,
    [branchId, memberId, actorUserId],
  );
  const summary: DeleteChecksRow = checks ?? {
    hasLegalHold: false,
    activeMembershipCount: 0,
    membershipCount: 0,
    nonVoidInvoiceCount: 0,
    invoiceCount: 0,
    outstandingMinor: 0,
    paymentCount: 0,
    refundCount: 0,
    attendanceCount: 0,
    biometricMappingCount: 0,
    hasLinkedPortalAccount: false,
    ownerMfaEnabled: false,
  };
  const blockers: string[] = [];
  if (summary.hasLegalHold) blockers.push("Active legal hold on member record.");
  if (summary.membershipCount > 0) {
    blockers.push(
      summary.activeMembershipCount > 0
        ? `Member has ${summary.activeMembershipCount} active/scheduled/frozen membership(s).`
        : `Member has ${summary.membershipCount} recorded membership(s) with immutable lifecycle events.`,
    );
  }
  if (summary.invoiceCount > 0) blockers.push(`Member has ${summary.invoiceCount} invoice record(s) on ledger.`);
  if (summary.paymentCount > 0 || summary.refundCount > 0) {
    blockers.push(`Member has ${summary.paymentCount} payment(s) and ${summary.refundCount} refund(s).`);
  }
  if (summary.attendanceCount > 0) blockers.push(`Member has ${summary.attendanceCount} attendance check-in(s).`);
  return { ...summary, blockers };
}

async function deleteCheck(context: Context) {
  queryKeys(context, []);
  const a = identify(context);
  const m = await member(context, context.params.id);
  const checks = await evaluateDeleteChecks(context, a.branchId, m.id, a.userId);
  etag(context, m.version);
  return {
    id: m.id,
    memberCode: m.memberCode,
    status: m.status,
    version: m.version,
    ...checks,
    eligibleForHardDelete: checks.blockers.length === 0,
    eligibleForAnonymize: m.status !== "anonymized" && !checks.hasLegalHold,
  };
}

async function deleteMember(context: Context) {
  queryKeys(context, []);
  const a = identify(context);
  const input = await json(context);
  const reason = string(input.reason, "reason", 500);
  if (reason.length < 10) invalid("Deletion reason must be at least 10 characters.");
  const confirmationText = string(input.confirmationText, "confirmationText", 80);
  if (!context.request.headers.get("if-match")?.trim()) {
    throw new Problem(428, "precondition-required", "If-Match header is required.");
  }
  await verifyOwnerStepUp(context, input, "member.delete");

  const out = await context.db.transaction(async () => {
    const m = await member(context, context.params.id, { lock: true });
    matchVersion(context, m.version);
    if (confirmationText !== `DELETE ${m.memberCode}`) {
      invalid(`Confirmation text must match DELETE ${m.memberCode}.`);
    }
    const checks = await evaluateDeleteChecks(context, a.branchId, m.id, a.userId);
    if (checks.hasLegalHold) {
      conflict("Cannot delete a member with an active legal hold.", "legal-hold-active");
    }
    if (checks.blockers.length > 0) {
      conflict(
        "Member has financial, membership, or attendance ledger history and cannot be permanently deleted. Use Anonymize Member PII instead.",
        "member-has-ledger-history",
      );
    }

    const biometricMappings = await context.db.rows<{ deviceSerial: string; externalUserId: string }>(
      `SELECT device_serial AS "deviceSerial", external_user_id AS "externalUserId"
       FROM forge.biometric_member_mappings WHERE branch_id=$1 AND member_id=$2`,
      [a.branchId, m.id],
    );
    await context.db.rows("DELETE FROM forge.trainer_assignments WHERE branch_id=$1 AND member_id=$2", [
      a.branchId,
      m.id,
    ]);
    await context.db.rows("DELETE FROM forge.bookings WHERE branch_id=$1 AND member_id=$2", [a.branchId, m.id]);
    await context.db.rows("DELETE FROM forge.consents WHERE branch_id=$1 AND member_id=$2", [a.branchId, m.id]);
    await context.db.rows("DELETE FROM forge.assessments WHERE branch_id=$1 AND member_id=$2", [a.branchId, m.id]);
    await context.db.rows(
      `DELETE FROM forge.workout_plan_versions
       WHERE plan_id IN (SELECT id FROM forge.workout_plans WHERE branch_id=$1 AND member_id=$2)`,
      [a.branchId, m.id],
    );
    await context.db.rows("DELETE FROM forge.workout_plans WHERE branch_id=$1 AND member_id=$2", [a.branchId, m.id]);
    await context.db.rows(
      "UPDATE forge.biometric_punch_events SET member_id=NULL WHERE branch_id=$1 AND member_id=$2",
      [a.branchId, m.id],
    );
    await context.db.rows("DELETE FROM forge.biometric_member_mappings WHERE branch_id=$1 AND member_id=$2", [
      a.branchId,
      m.id,
    ]);
    await context.db.rows("DELETE FROM forge.messaging_consents WHERE branch_id=$1 AND member_id=$2", [
      a.branchId,
      m.id,
    ]);
    await context.db.rows("DELETE FROM forge.reminder_jobs WHERE branch_id=$1 AND member_id=$2", [a.branchId, m.id]);
    await context.db.rows("DELETE FROM forge.deletion_requests WHERE branch_id=$1 AND member_id=$2", [
      a.branchId,
      m.id,
    ]);
    await context.db.rows("DELETE FROM forge.export_artifacts WHERE branch_id=$1 AND member_id=$2", [a.branchId, m.id]);
    await context.db.rows("DELETE FROM forge.legal_holds WHERE branch_id=$1 AND member_id=$2 AND NOT active", [
      a.branchId,
      m.id,
    ]);
    await context.db.rows(
      "UPDATE forge.leads SET converted_member_id=NULL WHERE branch_id=$1 AND converted_member_id=$2",
      [a.branchId, m.id],
    );

    const linkedUsers = await context.db.rows<{ id: string; auth_user_id: string | null }>(
      "SELECT id, auth_user_id FROM forge.users WHERE member_id=$1 FOR UPDATE",
      [m.id],
    );
    for (const account of linkedUsers) {
      await context.db.rows("DELETE FROM forge.sessions WHERE user_id=$1", [account.id]);
      await context.db.rows("DELETE FROM forge.mfa_challenges WHERE user_id=$1", [account.id]);
      await context.db.rows("DELETE FROM forge.mfa_credentials WHERE user_id=$1", [account.id]);
      await context.db.rows("DELETE FROM forge.mfa_recovery_codes WHERE user_id=$1", [account.id]);
      await context.db.rows("DELETE FROM forge.user_branches WHERE user_id=$1", [account.id]);
      if (account.auth_user_id) {
        await context.db.rows(
          "INSERT INTO forge.auth_erasure_tasks (auth_user_id,member_id) VALUES ($1,$2) ON CONFLICT DO NOTHING",
          [account.auth_user_id, m.id],
        );
      }
      await context.db.rows("DELETE FROM forge.users WHERE id=$1", [account.id]);
    }

    await insert(context.db, "privacy_action_tombstones", {
      id: id("pat"),
      branch_id: a.branchId,
      target_type: "member",
      target_id: m.id,
      action_type: "delete_member",
      effective_at: new Date(),
      reason_code: "owner_verified_delete",
      created_by: a.userId,
      created_at: new Date(),
    });
    await audit(context, "member.deleted", "member", m.id, { memberCode: m.memberCode, reason });
    await context.db.rows("DELETE FROM forge.members WHERE id=$1 AND branch_id=$2", [m.id, a.branchId]);
    return { id: m.id, memberCode: m.memberCode, biometrics: biometricMappings };
  });

  const tasks = await context.db.rows<{ auth_user_id: string }>(
    "SELECT auth_user_id FROM forge.auth_erasure_tasks WHERE member_id=$1",
    [out.id],
  );
  for (const task of tasks) {
    const deleted = await authAdmin().deleteUser(task.auth_user_id);
    if (deleted.error && deleted.error.status !== 404) {
      throw new Problem(
        503,
        "auth-unavailable",
        "The member was deleted. Retry cleanup or remove the Supabase portal identity.",
      );
    }
    await context.db.rows("DELETE FROM forge.auth_erasure_tasks WHERE auth_user_id=$1 AND member_id=$2", [
      task.auth_user_id,
      out.id,
    ]);
  }
  await deleteBiometricMappingsBestEffort(context, out.biometrics);
  return { id: out.id, memberCode: out.memberCode, deleted: true };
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
  { method: "GET", path: "/members/{id}/delete-check", access: owners, handler: deleteCheck },
  { method: "DELETE", path: "/members/{id}", access: owners, handler: deleteMember },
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
  { method: "GET", path: "/members/{id}/export", access: owners, handler: exportMember },
  {
    method: "GET",
    path: "/members/deletion-requests",
    access: owners,
    async handler(context) {
      queryKeys(context, ["cursor", "limit"]);
      const pageSize = limit(context, 100, 200);
      const filter = JSON.stringify(["deletion-requests"]);
      const after = decodeKeysetCursor<{ createdAt: string; id: string }>(context, filter);
      const rows = await context.db.rows<{ createdAt: Date; id: string }>(
        `
      SELECT id,member_id AS "memberId",status,reason,created_at AS "createdAt"
      FROM forge.deletion_requests WHERE branch_id=$1
        AND ($2::timestamptz IS NULL OR date_trunc('milliseconds',created_at) < $2::timestamptz
          OR (date_trunc('milliseconds',created_at) = $2::timestamptz AND id > $3::text))
      ORDER BY date_trunc('milliseconds',created_at) DESC,id LIMIT $4
    `,
        [identify(context).branchId, after?.createdAt ?? null, after?.id ?? null, pageSize + 1],
      );
      return finalizeKeysetPage(rows, pageSize, context, filter, (row) => ({
        createdAt: row.createdAt.toISOString(),
        id: row.id,
      }));
    },
  },
  { method: "POST", path: "/members/{id}/anonymize", access: owners, handler: anonymize },
];
