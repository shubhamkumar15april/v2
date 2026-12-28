import { branch } from "../services/branches";
import { desk } from "../domain/access";
import { limit, queryKeys, choice, day, instant, json, optional, string, type Data } from "../api/input";
import { addDays, gymDay } from "../domain/dates";
import { audit } from "../services/audit";
import { conflict, invalid, missing } from "../domain/problem";
import { created, etag, identify, matchVersion, type Context, type Route } from "../api/context";
import { decodeKeysetCursor, finalizeKeysetPage, ilikePattern } from "../api/pagination";
import { id } from "../platform/crypto";
import { insert } from "../platform/postgres";
import { idempotent } from "../services/idempotency";
import { personDetails, readPersonDetails, savePersonDetails, type PersonDetails } from "../services/person-details";
import { createMemberRecord } from "./members";
import { member, normalizePhone } from "../services/member-records";

async function renewals(context: Context) {
  queryKeys(context, ["window", "q", "cursor", "limit"]);
  const b = await branch(context);
  const today = gymDay(b.timeZone);
  const width = Number(context.query.get("window"));
  const days = Number.isInteger(width) && width >= 1 && width <= 60 ? width : 14;
  const q = ilikePattern(context.query.get("q"));
  const pageSize = limit(context);
  const filter = JSON.stringify(["renewals", days, q]);
  const cursor = decodeKeysetCursor<{ endDate: string; id: string }>(context, filter);
  const rows = await context.db.rows<{ endDate: string; membershipId: string }>(
    `
    SELECT s.id AS "membershipId",m.id AS "memberId",m.member_code AS "memberCode",
      m.first_name||' '||m.last_name AS "memberName",s.start_date AS "startDate",s.end_date AS "endDate",s.status,
      CASE WHEN f.id IS NOT NULL THEN jsonb_build_object('id',f.id,'outcome',f.outcome,'note',f.note,'followUpOn',f.follow_up_on)
        END AS "openFollowUp"
    FROM forge.memberships s JOIN forge.members m ON m.id=s.member_id AND m.branch_id=s.branch_id
    LEFT JOIN forge.renewal_follow_ups f ON f.membership_id=s.id AND f.branch_id=s.branch_id AND f.status='open'
    WHERE s.branch_id=$1 AND m.status NOT IN ('anonymized','inactive') AND s.status IN ('active','expired') AND s.cancel_effective_date IS NULL
      AND s.end_date BETWEEN $2 AND $3 AND NOT EXISTS (SELECT 1 FROM forge.memberships next WHERE next.previous_membership_id=s.id)
      AND ($4::text IS NULL OR m.search_text ILIKE $4)
      AND ($5::date IS NULL OR (s.end_date, s.id) > ($5::date, $6::text))
    ORDER BY s.end_date,s.id LIMIT $7
  `,
    [b.id, addDays(today, -days), addDays(today, days), q, cursor?.endDate ?? null, cursor?.id ?? null, pageSize + 1],
  );
  return finalizeKeysetPage(rows, pageSize, context, filter, (row) => ({ endDate: row.endDate, id: row.membershipId }));
}

async function writeFollowUp(context: Context) {
  const a = identify(context);
  const input = await json(context);
  const outcome = string(input.outcome, "outcome", 64);
  const note = optional(input.note, "note", 1000) ?? "";
  const target = context.params.id;
  const status = ["contacted", "will_renew"].includes(outcome) ? "open" : "closed";
  return context.db.transaction(async () => {
    if (
      !(await context.db.one("SELECT id FROM forge.memberships WHERE id=$1 AND branch_id=$2 FOR UPDATE", [
        target,
        a.branchId,
      ]))
    )
      missing("Membership not found.");
    if (input.closePreviousOpen !== false)
      await context.db.rows(
        `
      UPDATE forge.renewal_follow_ups SET status='closed',closed_at=now() WHERE branch_id=$1 AND membership_id=$2 AND status='open'
    `,
        [a.branchId, target],
      );
    const record = { id: id("fu"), membershipId: target, status, outcome, note };
    await insert(context.db, "renewal_follow_ups", {
      id: record.id,
      branch_id: a.branchId,
      membership_id: target,
      status,
      outcome,
      note,
      follow_up_on: input.followUpOn ? day(input.followUpOn, "followUpOn") : null,
      closed_at: status === "closed" ? new Date() : null,
      created_by: a.userId,
      created_at: new Date(),
    });
    await audit(context, "renewal.follow_up_created", "membership", target ?? "");
    return created(context, "/renewals", record);
  });
}

const transitions: Record<string, string[]> = {
  new: ["contacted", "lost"],
  contacted: ["trial_booked", "won", "lost"],
  trial_booked: ["won", "lost"],
  won: [],
  lost: ["contacted"],
};
type Lead = {
  id: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string | null;
  source: string;
  stage: string;
  followUpOn: string | null;
  convertedMemberId: string | null;
  lostReason: string | null;
  trialAt: Date | null;
  /** Null while the database is still waiting for the column. */
  details: PersonDetails | null;
  version: number;
};
const fields = `id,first_name AS "firstName",last_name AS "lastName",phone,email,source,stage,
  follow_up_on AS "followUpOn",owner_user_id AS "ownerUserId",converted_member_id AS "convertedMemberId",version`;
async function lead(context: Context, lock = false) {
  const value = await context.db.one<Lead>(
    `
    SELECT ${fields},lost_reason AS "lostReason",trial_at AS "trialAt",to_jsonb(leads)->'details' AS details
    FROM forge.leads WHERE id=$1 AND branch_id=$2${lock ? " FOR UPDATE" : ""}
  `,
    [context.params.id, identify(context).branchId],
  );
  if (!value) missing("Lead not found.");
  return value;
}

async function activity(context: Context, leadId: string, type: string, note: string) {
  const a = identify(context);
  const result = { id: id("la"), type, note, occurredAt: new Date() };
  await insert(context.db, "lead_activities", {
    id: result.id,
    branch_id: a.branchId,
    lead_id: leadId,
    type,
    note,
    occurred_at: result.occurredAt,
    actor_user_id: a.userId,
  });
  return result;
}

async function writeLead(context: Context, edit: boolean) {
  const a = identify(context);
  const input = await json(context);
  const b = await branch(context);
  return context.db.transaction(async () => {
    const current = edit ? await lead(context, true) : undefined;
    if (current) matchVersion(context, current.version);
    if (current && input.stage != null) return moveLead(context, current, input);
    const firstName =
      input.firstName == null && current ? current.firstName : string(input.firstName, "firstName", 100);
    const lastName = input.lastName == null && current ? current.lastName : string(input.lastName, "lastName", 100);
    const phone = input.phone == null && current ? current.phone : normalizePhone(input.phone, b.defaultCountryCode);
    if (!phone) invalid("A valid phone number is required.");
    const email = input.email == null ? (current?.email ?? null) : optional(input.email, "email", 256);
    const source =
      input.source == null ? (current?.source ?? "walk_in") : (optional(input.source, "source", 64) ?? "walk_in");
    const followUpOn =
      input.followUpOn == null
        ? (current?.followUpOn ?? null)
        : input.followUpOn
          ? day(input.followUpOn, "followUpOn")
          : null;
    const details = readPersonDetails(input.details, gymDay(b.timeZone), (value) =>
      normalizePhone(value, b.defaultCountryCode),
    );
    const result = {
      id: current?.id ?? id("ld"),
      firstName,
      lastName,
      phone,
      email,
      source,
      stage: current?.stage ?? "new",
      version: (current?.version ?? 0) + 1,
    };
    if (current)
      await context.db.rows(
        `
      UPDATE forge.leads SET first_name=$2,last_name=$3,phone=$4,email=$5,source=$6,follow_up_on=$7,version=version+1 WHERE id=$1
    `,
        [result.id, firstName, lastName, phone, email, source, followUpOn],
      );
    else {
      await insert(context.db, "leads", {
        id: result.id,
        branch_id: a.branchId,
        first_name: firstName,
        last_name: lastName,
        phone,
        email,
        source,
        follow_up_on: followUpOn,
        stage: "new",
        version: 1,
        owner_user_id: a.userId,
        created_at: new Date(),
      });
      await activity(context, result.id, "created", `Stage: new (${source})`);
    }
    await savePersonDetails(context, "leads", result.id, details);
    await audit(context, edit ? "lead.updated" : "lead.created", "lead", result.id);
    etag(context, result.version);
    return edit ? result : created(context, `/leads/${result.id}`, result);
  });
}

/** PATCH /leads/{id} with a `stage`: only the stage (with its reason or trial time) changes. */
async function moveLead(context: Context, item: Lead, input: Data) {
  const stage = choice(input.stage, "stage", Object.keys(transitions));
  if (item.stage !== stage && !transitions[item.stage]?.includes(stage)) {
    conflict(`Lead stage transition '${item.stage}' to '${stage}' is not permitted.`, "invalid-stage-transition");
  }
  const reason = stage === "lost" ? string(input.lostReason, "lostReason", 500) : null;
  await context.db.rows("UPDATE forge.leads SET stage=$2,lost_reason=$3,trial_at=$4,version=version+1 WHERE id=$1", [
    item.id,
    stage,
    reason,
    input.trialAt ? instant(input.trialAt, "trialAt") : item.trialAt,
  ]);
  await activity(context, item.id, "stage_changed", `${item.stage} -> ${stage}`);
  await audit(context, "lead.stage_changed", "lead", item.id, { from: item.stage, to: stage });
  etag(context, item.version + 1);
  return {
    id: item.id,
    firstName: item.firstName,
    lastName: item.lastName,
    phone: item.phone,
    email: item.email,
    source: item.source,
    stage,
    version: item.version + 1,
  };
}

async function convert(context: Context) {
  const a = identify(context);
  const input = await json(context);
  const confirmed = optional(input.confirmExistingMemberId, "confirmExistingMemberId", 64);
  return idempotent(context, input, async () => {
    const item = await lead(context, true);
    if (item.convertedMemberId)
      return { status: 200, body: { leadId: item.id, memberId: item.convertedMemberId, linkedExisting: false } };
    const matches = await context.db.rows<{ id: string; member_code: string }>(
      `
      SELECT id,member_code FROM forge.members WHERE branch_id=$1 AND phone=$2 AND status<>'anonymized' ORDER BY id
    `,
      [a.branchId, item.phone],
    );
    const selected = matches.find((match) => match.id === confirmed);
    if (matches.length && !selected)
      conflict(
        `Phone matches existing member ${matches[0]?.member_code}. Confirm the member before linking.`,
        "existing-member-phone-match",
      );
    if (confirmed && !selected) invalid("The confirmed member does not match this lead.");
    const linked = selected
      ? await member(context, selected.id, { lock: true, active: true })
      : await createMemberRecord(context, {
          firstName: item.firstName,
          lastName: item.lastName,
          phone: item.phone,
          email: item.email,
          details: item.details,
        });
    if (linked.phone !== item.phone) conflict("The linked member phone has changed.", "existing-member-phone-match");
    await context.db.rows("UPDATE forge.leads SET converted_member_id=$2,stage='won',version=version+1 WHERE id=$1", [
      item.id,
      linked.id,
    ]);
    await activity(
      context,
      item.id,
      "converted",
      selected ? `Linked to existing member ${linked.id}` : `Created new member ${linked.id}`,
    );
    await audit(context, "lead.converted", "lead", item.id, { memberId: linked.id, linkedExisting: !!selected });
    return { status: 200, body: { leadId: item.id, memberId: linked.id, linkedExisting: !!selected } };
  });
}

export const leadRoutes: Route[] = [
  { method: "GET", path: "/renewals", access: desk, handler: renewals },
  { method: "POST", path: "/memberships/{id}/follow-ups", access: desk, handler: writeFollowUp },
  {
    method: "POST",
    path: "/memberships/{id}/follow-ups/{followUpId}/close",
    access: desk,
    async handler(context) {
      const { branchId } = identify(context);
      return context.db.transaction(async () => {
        const record = await context.db.one<{ id: string; membershipId: string; status: string; closedAt: Date }>(
          `
        SELECT id,membership_id AS "membershipId",status,closed_at AS "closedAt" FROM forge.renewal_follow_ups
        WHERE id=$1 AND membership_id=$2 AND branch_id=$3 FOR UPDATE
      `,
          [context.params.followUpId, context.params.id, branchId],
        );
        if (!record) missing("Follow-up not found.");
        if (record.status === "closed") return record;
        const closedAt = new Date();
        await context.db.rows("UPDATE forge.renewal_follow_ups SET status='closed',closed_at=$2 WHERE id=$1", [
          record.id,
          closedAt,
        ]);
        await audit(context, "renewal.follow_up_closed", "membership", record.membershipId);
        return { ...record, status: "closed", closedAt };
      });
    },
  },
  {
    method: "GET",
    path: "/leads",
    access: desk,
    async handler(context) {
      queryKeys(context, ["stage", "source", "ownerId", "followUpDue", "q", "cursor", "limit"]);
      const b = await branch(context);
      const stage = context.query.get("stage") || null;
      const source = context.query.get("source") || null;
      const ownerId = context.query.get("ownerId") || null;
      const due = context.query.get("followUpDue")?.toLowerCase() === "true";
      const q = ilikePattern(context.query.get("q"));
      const pageSize = limit(context);
      const filter = JSON.stringify(["leads", stage, source, ownerId, due, q]);
      const cursor = decodeKeysetCursor<{ createdAt: string; id: string }>(context, filter);
      const rows = await context.db.rows<{ createdAt: string; id: string }>(
        `
      SELECT ${fields},created_at AS "createdAt" FROM forge.leads WHERE branch_id=$1 AND ($2::text IS NULL OR stage=$2)
        AND ($3::text IS NULL OR source=$3) AND ($4::text IS NULL OR owner_user_id=$4)
        AND (NOT $5::bool OR follow_up_on<=$6 AND stage NOT IN ('lost','won'))
        AND ($7::text IS NULL OR (first_name||' '||last_name||' '||phone||' '||coalesce(email,'')) ILIKE $7)
        AND ($8::timestamptz IS NULL OR (created_at, id) < ($8::timestamptz, $9::text))
      ORDER BY created_at DESC,id DESC LIMIT $10
    `,
        [
          b.id,
          stage,
          source,
          ownerId,
          due,
          gymDay(b.timeZone),
          q,
          cursor?.createdAt ?? null,
          cursor?.id ?? null,
          pageSize + 1,
        ],
      );
      const page = finalizeKeysetPage(rows, pageSize, context, filter, (row) => ({
        createdAt: row.createdAt,
        id: row.id,
      }));
      const counts = await context.db.rows<{ stage: string; count: number }>(
        "SELECT stage,count(*)::int AS count FROM forge.leads WHERE branch_id=$1 GROUP BY stage",
        [b.id],
      );
      return {
        items: page.items,
        funnel: Object.fromEntries(counts.map((row) => [row.stage, row.count])),
        nextCursor: page.nextCursor,
      };
    },
  },
  {
    method: "GET",
    path: "/leads/{id}",
    access: desk,
    async handler(context) {
      const { branchId } = identify(context);
      const item = await lead(context);
      const activities = await context.db.rows(
        `
      SELECT id,type,note,occurred_at AS "occurredAt",actor_user_id AS "actorUserId"
      FROM forge.lead_activities WHERE branch_id=$1 AND lead_id=$2 ORDER BY occurred_at DESC,id
    `,
        [branchId, item.id],
      );
      const matchingExistingMembers = await context.db.rows(
        `
      SELECT id,member_code AS "memberCode",first_name||' '||last_name AS "displayName"
      FROM forge.members WHERE branch_id=$1 AND phone=$2 AND status<>'anonymized' ORDER BY id
    `,
        [branchId, item.phone],
      );
      etag(context, item.version);
      return { ...item, details: personDetails(item.details), activities, matchingExistingMembers };
    },
  },
  { method: "POST", path: "/leads", access: desk, handler: (context) => writeLead(context, false) },
  { method: "PATCH", path: "/leads/{id}", access: desk, handler: (context) => writeLead(context, true) },
  {
    method: "POST",
    path: "/leads/{id}/activities",
    access: desk,
    async handler(context) {
      const input = await json(context);
      const item = await lead(context);
      return created(
        context,
        `/leads/${item.id}`,
        await activity(context, item.id, string(input.type, "type", 64), string(input.note, "note", 1000)),
      );
    },
  },
  { method: "POST", path: "/leads/{id}/convert", access: desk, handler: convert },
];
