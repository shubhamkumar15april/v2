import { branch, type Branch, sessionBranch } from "../services/branches";
import { desk, management } from "../domain/access";
import { limit, queryKeys, choice, day, instant, integer, json, object, optional, string } from "../api/input";
import { addDays, gymDay } from "../domain/dates";
import { audit } from "../services/audit";
import { conflict, forbidden, invalid, missing, Problem } from "../domain/problem";
import { created, etag, identify, matchVersion, type Context, type Route } from "../api/context";
import { decodeKeysetCursor, finalizeKeysetPage, ilikePattern } from "../api/pagination";
import { id } from "../platform/crypto";
import { insert } from "../platform/postgres";
import { idempotent } from "../services/idempotency";
import { occupancy } from "./frontdesk";
import { member } from "../services/member-records";
import { reconcileVisitor } from "../services/membership-lifecycle";

type Class = {
  id: string;
  name: string;
  trainerId: string | null;
  startsAt: Date;
  endsAt: Date;
  capacity: number;
  status: string;
  version: number;
  deliveryMode: string;
  meetingUrl: string | null;
  location: string | null;
};
const fields = `c.id,c.name,c.trainer_id AS "trainerId",c.starts_at AS "startsAt",c.ends_at AS "endsAt",c.capacity,
  c.status,c.version,c.delivery_mode AS "deliveryMode",c.meeting_url AS "meetingUrl",c.location`;

async function gymClass(context: Context, classId = context.params.id, lock = false) {
  const result = await context.db.one<Class>(
    `SELECT ${fields} FROM forge.classes c WHERE c.id=$1 AND c.branch_id=$2${lock ? " FOR UPDATE" : ""}`,
    [classId, identify(context).branchId],
  );
  if (!result) missing("Class not found.");
  return result;
}

/** Bookings and waitlist in queue order, at most 500; a member sees only their own. */
async function classBookings(context: Context, classId: string) {
  const a = identify(context);
  return context.db.rows(
    `
      SELECT b.id,b.branch_id AS "branchId",b.class_id AS "classId",b.member_id AS "memberId",b.status,b.waitlist_seq AS "waitlistSeq",
        b.skip_reason AS "skipReason",b.late_cancel AS "lateCancel",b.created_by AS "createdBy",b.created_at AS "createdAt",b.cancelled_at AS "cancelledAt",
        m.member_code AS "memberCode",CASE WHEN m.id IS NULL THEN NULL ELSE trim(m.first_name||' '||m.last_name) END AS "memberName"
      FROM forge.bookings b LEFT JOIN forge.members m ON m.id=b.member_id AND m.branch_id=b.branch_id
      WHERE b.branch_id=$1 AND b.class_id=$2 AND (NOT $3::bool OR b.member_id=$4)
      ORDER BY coalesce(b.waitlist_seq,0),b.created_at,b.id LIMIT 500
    `,
    [a.branchId, classId, a.role === "member", a.memberId],
  );
}

/** Validates the delivery mode and meeting URL (exported for the .NET parity vectors). */
export function delivery(mode: unknown, url: unknown, location: unknown) {
  const result = {
    deliveryMode: choice(mode, "deliveryMode", ["in_person", "google_meet", "zoom", "hybrid"]),
    meetingUrl: null as string | null,
    location: optional(location, "location"),
  };
  if (result.deliveryMode === "in_person") return result;
  let parsed: URL;
  try {
    parsed = new URL(string(url, "meetingUrl", 500));
  } catch {
    invalid("A valid HTTPS meeting URL is required.");
  }
  const meet = parsed.hostname === "meet.google.com";
  const zoom = parsed.hostname === "zoom.us" || parsed.hostname.endsWith(".zoom.us");
  if (
    parsed.protocol !== "https:" ||
    parsed.username ||
    parsed.password ||
    (result.deliveryMode === "google_meet" && !meet) ||
    (result.deliveryMode === "zoom" && !zoom) ||
    (result.deliveryMode === "hybrid" && !meet && !zoom)
  )
    invalid("Enter an HTTPS meeting URL for the selected provider.");
  return { ...result, meetingUrl: parsed.href };
}

/** Bookings that hold a seat: marking who came must not free the seat or hide the booking (WF-35). */
export const seatStatuses = "('booked','attended','no_show')";

/**
 * PATCH /classes/{id} with `attendance`: who came to the class (WF-35). Only the listed bookings change, so two people
 * can mark the same class; `booked` takes a mark back. Open once the class starts.
 */
async function markAttendance(context: Context, c: Class, raw: unknown) {
  const a = identify(context);
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 500) invalid("attendance must list 1 to 500 bookings.");
  const marks = new Map<string, string>();
  for (const value of raw) {
    const row = object(value);
    marks.set(
      string(row.bookingId, "bookingId", 64),
      choice(row.status, "status", ["attended", "no_show", "booked"] as const),
    );
  }
  if (c.status !== "scheduled") conflict("Class is cancelled.");
  if (c.startsAt > new Date()) conflict("Attendance can be marked once the class has started.");
  const changed = await context.db.rows(
    `
      UPDATE forge.bookings b SET status=mark.status FROM unnest($3::text[],$4::text[]) mark(id,status)
      WHERE b.id=mark.id AND b.class_id=$1 AND b.branch_id=$2 AND b.status IN ${seatStatuses} RETURNING b.id
    `,
    [c.id, a.branchId, [...marks.keys()], [...marks.values()]],
  );
  if (changed.length !== marks.size) missing("Booking not found.");
  const count = (status: string) => [...marks.values()].filter((s) => s === status).length;
  await audit(context, "class.attendance_marked", "class", c.id, {
    attended: count("attended"),
    noShow: count("no_show"),
    cleared: count("booked"),
  });
  etag(context, c.version);
  return {
    id: c.id,
    name: c.name,
    trainerId: c.trainerId,
    startsAt: c.startsAt.toISOString(),
    endsAt: c.endsAt.toISOString(),
    capacity: c.capacity,
    status: c.status,
    version: c.version,
    deliveryMode: c.deliveryMode,
    meetingUrl: c.meetingUrl,
    location: c.location,
  };
}

/** PATCH /classes/{id} with `status: "cancelled"`: only the status changes, and every open booking is cancelled with it. */
async function cancelClass(context: Context, c: Class) {
  const a = identify(context);
  const cancelled = await context.db.one<{ version: number }>(
    "UPDATE forge.classes SET status='cancelled',version=version+1 WHERE id=$1 AND status<>'cancelled' RETURNING version",
    [c.id],
  );
  const affected = await context.db.rows<{ member_id: string }>(
    `
      UPDATE forge.bookings SET status='cancelled',cancelled_at=now() WHERE class_id=$1 AND branch_id=$2
        AND status IN ('booked','waitlisted') RETURNING member_id
    `,
    [c.id, a.branchId],
  );
  await audit(context, "class.cancelled", "class", c.id, { affectedCount: affected.length });
  const version = cancelled?.version ?? c.version;
  etag(context, version);
  return {
    id: c.id,
    name: c.name,
    trainerId: c.trainerId,
    startsAt: c.startsAt.toISOString(),
    endsAt: c.endsAt.toISOString(),
    capacity: c.capacity,
    status: "cancelled",
    version,
    deliveryMode: c.deliveryMode,
    meetingUrl: c.meetingUrl,
    location: c.location,
  };
}

async function writeClass(context: Context, isUpdate: boolean) {
  const a = identify(context);
  const input = await json(context);
  return context.db.transaction(async () => {
    const existing = isUpdate ? await gymClass(context, context.params.id, true) : undefined;
    if (existing) matchVersion(context, existing.version);
    if (existing && input.status != null) {
      choice(input.status, "status", ["cancelled"]);
      return cancelClass(context, existing);
    }
    if (existing && input.attendance != null) return markAttendance(context, existing, input.attendance);
    const name = input.name == null && existing ? existing.name : string(input.name, "name");
    const trainerId =
      input.trainerId == null ? (existing?.trainerId ?? null) : optional(input.trainerId, "trainerId", 64);
    const startsAt =
      input.startsAt == null && existing ? existing.startsAt.toISOString() : instant(input.startsAt, "startsAt");
    const endsAt = input.endsAt == null && existing ? existing.endsAt.toISOString() : instant(input.endsAt, "endsAt");
    if (endsAt <= startsAt) invalid("Class must end after it starts.");
    const capacity =
      input.capacity == null && existing ? existing.capacity : integer(input.capacity, "capacity", 1, 2_147_483_647);
    if (
      trainerId &&
      !(await context.db.one("SELECT 1 FROM forge.trainers WHERE id=$1 AND branch_id=$2", [trainerId, a.branchId]))
    )
      missing("Trainer not found.");
    const options = delivery(
      input.deliveryMode ?? existing?.deliveryMode ?? "in_person",
      input.meetingUrl ?? existing?.meetingUrl,
      input.location ?? existing?.location,
    );
    const result = {
      id: existing?.id ?? id("cls"),
      name,
      trainerId,
      startsAt,
      endsAt,
      capacity,
      status: existing?.status ?? "scheduled",
      version: (existing?.version ?? 0) + 1,
      ...options,
    };
    if (existing) {
      if (
        capacity < existing.capacity &&
        (await context.db.one(
          `
        SELECT 1 FROM forge.bookings WHERE class_id=$1 AND status IN ${seatStatuses} HAVING count(*)>$2
      `,
          [existing.id, capacity],
        ))
      )
        conflict("Capacity is below the number of current bookings.");
      await context.db.rows(
        `
        UPDATE forge.classes SET name=$2,trainer_id=$3,starts_at=$4,ends_at=$5,capacity=$6,
          delivery_mode=$7,meeting_url=$8,location=$9,version=version+1 WHERE id=$1
      `,
        [
          result.id,
          name,
          trainerId,
          startsAt,
          endsAt,
          capacity,
          options.deliveryMode,
          options.meetingUrl,
          options.location,
        ],
      );
      // Free seats in an upcoming class go to the waitlist first, so new bookings cannot jump the queue. Any save
      // fills them, so re-saving a class also repairs a waitlist left behind while seats were free.
      if (result.status === "scheduled" && Date.parse(startsAt) > Date.now()) {
        const booked = await context.db.one<{ count: number }>(
          `SELECT count(*)::int AS count FROM forge.bookings WHERE class_id=$1 AND status IN ${seatStatuses}`,
          [existing.id],
        );
        await promoteWaitlist(
          context,
          await branch(context),
          existing.id,
          new Date(startsAt),
          capacity - (booked?.count ?? 0),
        );
      }
    } else
      await insert(context.db, "classes", {
        id: result.id,
        branch_id: a.branchId,
        name,
        trainer_id: trainerId,
        starts_at: startsAt,
        ends_at: endsAt,
        capacity,
        delivery_mode: options.deliveryMode,
        meeting_url: options.meetingUrl,
        location: options.location,
        status: result.status,
        version: result.version,
        created_by: a.userId,
        created_at: new Date(),
      });
    await audit(context, isUpdate ? "class.updated" : "class.created", "class", result.id);
    etag(context, result.version);
    return isUpdate ? result : created(context, `/classes/${result.id}`, result);
  });
}

/** A desk check-in. With an `overrideReason` (Management only) it lets in a member without an active membership. */
async function checkIn(context: Context) {
  const a = identify(context);
  const input = await json(context);
  const override = input.overrideReason != null;
  if (override && !(management as readonly string[]).includes(a.role)) forbidden();
  const memberId = string(input.memberId, "memberId", 64);
  const reason = override ? string(input.overrideReason, "reason", 300) : null;
  if (!override && input.source != null && input.source !== "desk") invalid("Standard check-in source must be 'desk'.");
  const b = await branch(context);
  const now = new Date();
  const today = gymDay(b.timeZone, now);
  const result = await context.db.transaction(async () => {
    const m = await member(context, memberId, { lock: true });
    if (m.status === "anonymized") conflict("Anonymized members cannot check in.");
    await reconcileVisitor(context, b, memberId, today);
    const attendanceId = id("att");
    const source = override ? "manual_override" : "desk";
    // One trip: the row is written only when nothing stands in its way, and what stood in its way comes back.
    const found = await context.db.one<{ access: string | null; duplicate: Date | null; amount: number }>(
      `
      WITH found AS MATERIALIZED (SELECT forge.member_access_status($1,$2,$4::date) AS access,
        (SELECT checked_in_at FROM forge.attendance WHERE branch_id=$1 AND member_id=$2
        AND checked_in_at >= $3::timestamptz - make_interval(mins=>coalesce(
          (SELECT (value->>'duplicateCheckInMinutes')::int FROM forge.settings WHERE branch_id=$1 AND key='policies'),60))
        ORDER BY checked_in_at DESC LIMIT 1) AS duplicate,
        coalesce((SELECT sum(i.total_minor - coalesce((SELECT sum(amount_minor) FROM forge.payment_allocations WHERE invoice_id=i.id),0))
          FROM forge.invoices i WHERE i.branch_id=$1 AND i.member_id=$2 AND i.status IN ('open','partially_paid')),0)::float8 AS amount),
      saved AS (INSERT INTO forge.attendance
          (id,branch_id,member_id,gym_day,checked_in_at,source,override_reason,recorded_by,created_at)
        SELECT $5,$1,$2,$4::date,$3::timestamptz,$6,$7,$8,$3::timestamptz FROM found
        WHERE duplicate IS NULL AND ($9::bool OR access='active'))
      SELECT access,duplicate,amount FROM found
    `,
      [b.id, memberId, now, today, attendanceId, source, reason, a.userId, override],
    );
    const active = found?.access === "active";
    if (found?.duplicate)
      return new Problem(
        409,
        "duplicate-checkin",
        `Duplicate check-in rejected. Prior check-in at ${found.duplicate.toISOString()}.`,
      );
    if (!active && !override)
      return new Problem(403, "no-active-membership", "Member does not have an active membership covering today.");
    const result = {
      id: attendanceId,
      memberId,
      checkedInAt: now,
      gymDay: today,
      source,
      accessStatus: active ? "active" : "override",
      outstandingMinor: found?.amount ?? 0,
      currency: b.currency,
    };
    if (override) await audit(context, "attendance.manual_override", "attendance", result.id, { memberId });
    return result;
  });
  if (result instanceof Problem) throw result;
  return created(context, `/attendance/${result.id}`, result);
}

async function createBooking(context: Context) {
  const a = identify(context);
  const input = await json(context);
  const classId = string(input.classId, "classId", 64);
  const memberId = string(input.memberId, "memberId", 64);
  const b = await branch(context);
  const today = gymDay(b.timeZone);
  return idempotent(context, input, async () => {
    const m = await member(context, memberId, { lock: true });
    if (m.status === "anonymized") conflict("Anonymized members cannot book.");
    await reconcileVisitor(context, b, m.id, today);
    const c = await gymClass(context, classId, true);
    if (c.status !== "scheduled") conflict("Class is cancelled.");
    const classDay = gymDay(b.timeZone, c.startsAt);
    // Everything the rules below need, in one trip, read once the class is locked.
    const found = await context.db.one<{
      policies: string | null;
      existing: Record<string, unknown> | null;
      covered: boolean;
      booked: number;
      sequence: number;
    }>(
      `
      SELECT (SELECT value::text FROM forge.settings WHERE branch_id=$1 AND key='policies') AS policies,
        (SELECT jsonb_build_object('id',id,'classId',class_id,'memberId',member_id,'status',status,'waitlistPosition',waitlist_seq)
          FROM forge.bookings WHERE branch_id=$1 AND class_id=$2 AND member_id=$3
            AND status IN ('booked','waitlisted','attended','no_show') LIMIT 1) AS existing,
        EXISTS (SELECT 1 FROM forge.memberships WHERE branch_id=$1 AND member_id=$3 AND status IN ('active','scheduled')
          AND start_date<=$4 AND end_date>=$4 AND (cancel_effective_date IS NULL OR cancel_effective_date>$4)) AS covered,
        count(*) FILTER (WHERE status IN ${seatStatuses})::int AS booked,coalesce(max(waitlist_seq),0) AS sequence
      FROM forge.bookings WHERE class_id=$2 AND branch_id=$1
    `,
      [b.id, c.id, m.id, classDay],
    );
    let bookingWindowDays = 14;
    if (found?.policies) {
      try {
        const parsed = JSON.parse(found.policies) as { bookingWindowDays?: unknown };
        if (typeof parsed.bookingWindowDays === "number" && Number.isInteger(parsed.bookingWindowDays)) {
          bookingWindowDays = Math.min(90, Math.max(1, parsed.bookingWindowDays));
        }
      } catch {
        // Fallback to default 14-day window
      }
    }
    if (classDay < today || classDay > addDays(today, bookingWindowDays) || c.endsAt <= new Date()) {
      invalid(`Class booking is outside the allowed ${bookingWindowDays}-day window.`);
    }
    if (found?.existing) return { status: 200, body: found.existing };
    if (!found?.covered) invalid("Member does not hold an active or scheduled membership covering the class date.");
    const status = found.booked >= c.capacity ? "waitlisted" : "booked";
    const waitlistPosition = status === "waitlisted" ? found.sequence + 1 : null;
    const bookingId = id("bkg");
    await insert(context.db, "bookings", {
      id: bookingId,
      branch_id: b.id,
      class_id: c.id,
      member_id: m.id,
      status,
      waitlist_seq: waitlistPosition,
      late_cancel: false,
      created_by: a.userId,
      created_at: new Date(),
    });
    await audit(context, "booking.created", "booking", bookingId, { status });
    return {
      status: 201,
      location: `/classes/${c.id}`,
      body: { id: bookingId, classId: c.id, memberId: m.id, status, waitlistPosition },
    };
  });
}

/**
 * Moves up to `seats` eligible waitlisted bookings to booked, in waitlist order. Ineligible entries met on the way
 * are closed as skipped, so the next eligible member gets the seat. Returns the promoted booking ids.
 */
async function promoteWaitlist(context: Context, b: Branch, classId: string, startsAt: Date, seats: number) {
  const promoted: string[] = [];
  if (seats <= 0) return promoted;
  const candidates = await context.db.rows<{ id: string; anonymized: boolean; eligible: boolean }>(
    `
    SELECT b.id,m.status='anonymized' AS anonymized,m.status<>'anonymized' AND EXISTS (
      SELECT 1 FROM forge.memberships s
      LEFT JOIN forge.freezes f ON f.membership_id=s.id AND f.status IN ('scheduled','active')
      WHERE s.member_id=m.id AND s.branch_id=$1 AND s.status IN ('active','scheduled','frozen')
        AND s.start_date<=$3 AND (s.cancel_effective_date IS NULL OR s.cancel_effective_date>$3)
        AND CASE
          WHEN f.status='active' AND f.planned_resume_date <= $4
            THEN $3 <= f.planned_resume_date + f.remaining_days - 1
          WHEN f.status='scheduled' AND f.start_date <= $4 AND f.planned_resume_date <= $4
            THEN $3 <= s.end_date + (f.planned_resume_date - f.start_date)
          WHEN s.status IN ('active','scheduled') AND (f.start_date IS NULL OR f.start_date > $4) THEN $3 <= s.end_date
          ELSE false
        END
    ) AS eligible
    FROM forge.bookings b JOIN forge.members m ON m.id=b.member_id AND m.branch_id=b.branch_id
    WHERE b.branch_id=$1 AND b.class_id=$2 AND b.status='waitlisted'
    ORDER BY b.waitlist_seq,b.created_at,b.id FOR UPDATE OF b
  `,
    [b.id, classId, gymDay(b.timeZone, startsAt), gymDay(b.timeZone)],
  );
  for (const next of candidates) {
    if (promoted.length >= seats) break;
    if (next.eligible) {
      await context.db.rows("UPDATE forge.bookings SET status='booked',waitlist_seq=NULL WHERE id=$1", [next.id]);
      await audit(context, "booking.waitlist_promoted", "booking", next.id);
      promoted.push(next.id);
      continue;
    }
    await context.db.rows("UPDATE forge.bookings SET status='skipped',skip_reason=$2 WHERE id=$1", [
      next.id,
      next.anonymized ? "Member anonymized" : "No eligible membership covering class date",
    ]);
    await audit(context, "booking.waitlist_skipped", "booking", next.id);
  }
  return promoted;
}

async function cancelBooking(context: Context) {
  const b = await branch(context);
  return context.db.transaction(async () => {
    const basic = await context.db.one<{ class_id: string }>(
      "SELECT class_id FROM forge.bookings WHERE id=$1 AND branch_id=$2",
      [context.params.id, b.id],
    );
    if (!basic) missing("Booking not found.");
    const c = await gymClass(context, basic.class_id, true);
    const booking = await context.db.one<{ id: string; status: string }>(
      "SELECT id,status FROM forge.bookings WHERE id=$1 AND branch_id=$2 FOR UPDATE",
      [context.params.id, b.id],
    );
    if (!booking) missing("Booking not found.");
    if (!["booked", "waitlisted"].includes(booking.status)) conflict("Booking is already closed.");
    const lateCancel = +c.startsAt - Date.now() < 7_200_000;
    await context.db.rows(
      "UPDATE forge.bookings SET status='cancelled',late_cancel=$2,cancelled_at=now() WHERE id=$1",
      [booking.id, lateCancel],
    );
    await audit(context, "booking.cancelled", "booking", booking.id, { lateCancel });
    const promotedBookingId =
      booking.status === "booked" && c.status === "scheduled" && c.startsAt > new Date()
        ? ((await promoteWaitlist(context, b, c.id, c.startsAt, 1))[0] ?? null)
        : null;
    return { id: booking.id, status: "cancelled", lateCancel, promotedBookingId };
  });
}

const dateFilter = (value: string | null, key: string) => (value ? day(value, key) : null);

export const classRoutes: Route[] = [
  { method: "POST", path: "/check-ins", access: desk, handler: checkIn },
  {
    method: "GET",
    path: "/attendance",
    access: desk,
    async handler(context) {
      queryKeys(context, ["from", "to", "source", "memberId", "q", "cursor", "limit"]);
      const a = identify(context);
      const fromDay = dateFilter(context.query.get("from"), "from");
      const toDay = dateFilter(context.query.get("to"), "to");
      const source = context.query.get("source") || null;
      const memberId = context.query.get("memberId") || null;
      const q = ilikePattern(context.query.get("q"));
      const pageSize = limit(context);
      const filter = JSON.stringify(["attendance", fromDay, toDay, source, memberId, q]);
      const cursor = decodeKeysetCursor<{ checkedInAt: string; id: string }>(context, filter);
      const rows = await context.db.rows<{ checkedInAt: string; id: string }>(
        `
      SELECT a.id,a.member_id AS "memberId",m.member_code AS "memberCode",
        m.first_name||' '||m.last_name AS "memberName",
        a.checked_in_at AS "checkedInAt",a.gym_day AS "gymDay",a.source,a.override_reason AS "overrideReason"
      FROM forge.attendance a
      LEFT JOIN forge.members m ON m.id=a.member_id AND m.branch_id=a.branch_id
      WHERE a.branch_id=$1 AND ($2::date IS NULL OR a.gym_day >= $2)
        AND ($3::date IS NULL OR a.gym_day <= $3) AND ($4::text IS NULL OR a.source=$4)
        AND ($5::text IS NULL OR a.member_id=$5)
        AND ($6::text IS NULL OR coalesce(m.search_text,'') ILIKE $6)
        AND ($7::timestamptz IS NULL OR (a.checked_in_at, a.id) < ($7::timestamptz, $8::text))
      ORDER BY a.checked_in_at DESC,a.id DESC LIMIT $9
    `,
        [
          a.branchId,
          fromDay,
          toDay,
          source,
          memberId,
          q,
          cursor?.checkedInAt ?? null,
          cursor?.id ?? null,
          pageSize + 1,
        ],
      );
      const page = finalizeKeysetPage(rows, pageSize, context, filter, (row) => ({
        checkedInAt: row.checkedInAt,
        id: row.id,
      }));
      // Who is in the gym now comes with the first page; "load more" does not repeat it.
      return { ...page, occupancy: cursor ? null : await occupancy(context, await branch(context)) };
    },
  },
  {
    method: "GET",
    path: "/classes",
    access: "session",
    async handler(context) {
      const a = identify(context);
      queryKeys(context, ["from", "to", "trainerId", "cursor", "limit"]);
      const b = sessionBranch(context);
      const fromDay = dateFilter(context.query.get("from"), "from");
      const toDay = dateFilter(context.query.get("to"), "to");
      const trainerFilter = context.query.get("trainerId") || null;
      const pageSize = limit(context);
      const filter = JSON.stringify(["classes", a.role, a.trainerId, a.memberId, fromDay, toDay, trainerFilter]);
      const cursor = decodeKeysetCursor<{ startsAt: string; id: string }>(context, filter);
      const rows = await context.db.rows<{ startsAt: string; id: string }>(
        `
      SELECT c.id,c.name,c.trainer_id AS "trainerId",c.starts_at AS "startsAt",c.ends_at AS "endsAt",c.capacity,
        c.status,c.version,c.delivery_mode AS "deliveryMode",
        CASE WHEN $7::bool AND NOT EXISTS (
          SELECT 1 FROM forge.bookings bk WHERE bk.branch_id=c.branch_id AND bk.class_id=c.id AND bk.member_id=$8 AND bk.status IN ${seatStatuses}
        ) THEN NULL ELSE c.meeting_url END AS "meetingUrl",
        c.location,
        bookings.booked AS "bookedCount",bookings.waitlisted AS "waitlistCount"
      FROM forge.classes c CROSS JOIN LATERAL (
        SELECT count(*) FILTER(WHERE status IN ${seatStatuses})::int AS booked,
          count(*) FILTER(WHERE status='waitlisted')::int AS waitlisted FROM forge.bookings WHERE class_id=c.id
      ) bookings
      WHERE c.branch_id=$1 AND (NOT $2::bool OR c.trainer_id=$3) AND ($4::text IS NULL OR c.trainer_id=$4)
        AND ($5::date IS NULL OR (c.starts_at AT TIME ZONE $9)::date >= $5)
        AND ($6::date IS NULL OR (c.starts_at AT TIME ZONE $9)::date <= $6)
        AND ($10::timestamptz IS NULL OR (c.starts_at, c.id) > ($10::timestamptz, $11::text))
      ORDER BY c.starts_at,c.id LIMIT $12
    `,
        [
          a.branchId,
          a.role === "trainer",
          a.trainerId,
          trainerFilter,
          fromDay,
          toDay,
          a.role === "member",
          a.memberId,
          b.timeZone,
          cursor?.startsAt ?? null,
          cursor?.id ?? null,
          pageSize + 1,
        ],
      );
      return finalizeKeysetPage(rows, pageSize, context, filter, (row) => ({ startsAt: row.startsAt, id: row.id }));
    },
  },
  {
    method: "GET",
    path: "/classes/{id}",
    access: "session",
    async handler(context) {
      const a = identify(context);
      const c = await gymClass(context);
      if (a.role === "trainer" && (!a.trainerId || c.trainerId !== a.trainerId)) missing("Class not found.");
      if (a.role === "member") {
        const booked = a.memberId
          ? await context.db.one(
              `SELECT 1 FROM forge.bookings WHERE branch_id=$1 AND class_id=$2 AND member_id=$3
                 AND status IN ${seatStatuses} LIMIT 1`,
              [a.branchId, c.id, a.memberId],
            )
          : null;
        if (!booked) c.meetingUrl = null;
      }
      etag(context, c.version);
      return { ...c, bookings: await classBookings(context, c.id) };
    },
  },
  { method: "POST", path: "/classes", access: desk, handler: (context) => writeClass(context, false) },
  { method: "PATCH", path: "/classes/{id}", access: desk, handler: (context) => writeClass(context, true) },
  { method: "POST", path: "/bookings", access: desk, handler: createBooking },
  { method: "POST", path: "/bookings/{id}/cancel", access: desk, handler: cancelBooking },
];
