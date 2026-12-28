// Owner and manager alerts (round 14): plan expiries, overdue dues, members without an active plan and payment
// events that failed or could not be matched, and whether the daily jobs ran. Read-only; every figure is branch-scoped and computed on request from
// the same tables the screens they link to read, so the bell, the dashboard and those screens agree.
import { sessionBranch } from "../services/branches";
import { management } from "../domain/access";
import { queryKeys } from "../api/input";
import type { Context, Route } from "../api/context";
import { gymDay } from "../domain/dates";
import { jobHealthSql, type JobHealth } from "../services/job-health";

/** Items listed per alert; the counts are always complete. */
const SAMPLE = 5;
/** Payment events older than this are not alerted on (they stay on Payments → Online payments). */
const FAILED_PAYMENT_DAYS = 7;

const renewalWindow = `coalesce((SELECT (value->>'renewalWindowDays')::int FROM forge.settings
  WHERE branch_id=$1 AND key='policies'),14)`;

// Parameters of all four: $1 branch, $2 today, $3 items to list, $4 days of failed payments.

// Active memberships ending inside the renewal window that nobody has renewed or cancelled yet.
const expiringSql = `WITH due AS (
    SELECT s.id AS "membershipId",s.member_id AS "memberId",m.member_code AS "memberCode",
      trim(m.first_name||' '||m.last_name) AS "memberName",p.name AS "planName",s.end_date::text AS "endDate"
    FROM forge.memberships s
    JOIN forge.members m ON m.id=s.member_id AND m.branch_id=s.branch_id
    JOIN forge.plan_versions v ON v.id=s.plan_version_id
    JOIN forge.plans p ON p.id=v.plan_id
    WHERE s.branch_id=$1 AND s.status='active' AND s.cancel_effective_date IS NULL AND m.status<>'anonymized'
      AND s.end_date BETWEEN $2::date AND $2::date + ${renewalWindow}
      AND NOT EXISTS (SELECT 1 FROM forge.memberships r WHERE r.branch_id=s.branch_id AND r.previous_membership_id=s.id))
  SELECT (SELECT count(*)::int FROM due) AS count, ${renewalWindow} AS window_days,
    coalesce((SELECT jsonb_agg(d ORDER BY d."endDate",d."membershipId")
      FROM (SELECT * FROM due ORDER BY "endDate","membershipId" LIMIT $3) d),'[]') AS items`;

// Unpaid invoices past their due date (same rule as the overdue reminder run).
const overdueSql = `WITH overdue AS (
    SELECT i.id AS "invoiceId",i.number AS "invoiceNumber",i.member_id AS "memberId",m.member_code AS "memberCode",
      trim(m.first_name||' '||m.last_name) AS "memberName",i.due_date::text AS "dueDate",
      (i.total_minor-alloc.net)::float8 AS "outstandingMinor",i.currency
    FROM forge.invoices i
    JOIN forge.members m ON m.id=i.member_id AND m.branch_id=i.branch_id
    CROSS JOIN LATERAL (SELECT coalesce(sum(amount_minor),0) AS net FROM forge.payment_allocations
      WHERE invoice_id=i.id) alloc
    WHERE i.branch_id=$1 AND i.status IN ('open','partially_paid') AND i.due_date<$2::date AND i.total_minor>alloc.net
      AND m.status<>'anonymized')
  SELECT (SELECT count(*)::int FROM overdue) AS count,
    (SELECT coalesce(sum("outstandingMinor"),0)::float8 FROM overdue) AS outstanding,
    coalesce((SELECT jsonb_agg(o ORDER BY o."dueDate",o."invoiceId")
      FROM (SELECT * FROM overdue ORDER BY "dueDate","invoiceId" LIMIT $3) o),'[]') AS items`;

// Members without a plan covering today, by the access status the Members list filters on. One pass over the
// branch's memberships: asking member_access_status() about each member took a second for 5,000 members.
const inactiveSql = `SELECT count(*) FILTER (WHERE a.status='expired')::int AS expired,
    count(*) FILTER (WHERE a.status='frozen')::int AS frozen,
    count(*) FILTER (WHERE a.status='none')::int AS none
  FROM (
    SELECT CASE
      WHEN bool_or(s.status='active' AND s.start_date<=$2::date AND s.end_date+grace.days>=$2::date) THEN 'active'
      WHEN bool_or(s.status='frozen') THEN 'frozen'
      WHEN bool_or(s.status='scheduled' AND s.start_date>$2::date) THEN 'scheduled'
      WHEN count(s.id)>0 THEN 'expired'
      ELSE 'none' END AS status
    FROM forge.members m
    CROSS JOIN (SELECT greatest(coalesce((SELECT (value->>'graceDays')::int FROM forge.settings
      WHERE branch_id=$1 AND key='policies'),0),0) AS days) grace
    LEFT JOIN forge.memberships s ON s.branch_id=m.branch_id AND s.member_id=m.id
    WHERE m.branch_id=$1 AND m.status NOT IN ('anonymized','inactive') GROUP BY m.id) a`;

// Gateway payment events in the last week that failed or matched no open invoice.
const failedSql = `WITH failed AS (
    SELECT id,event_type AS "eventType",reconciliation_status AS "reconciliationStatus",
      amount_minor::float8 AS "amountMinor",currency,received_at AS "receivedAt"
    FROM forge.payment_webhook_events e
    WHERE branch_id=$1 AND received_at >= now() - make_interval(days => $4)
      AND (event_type ILIKE '%fail%' OR reconciliation_status='unmatched')
      -- An authorised or failed attempt whose payment was recorded after all needs nobody's attention.
      AND NOT EXISTS (SELECT 1 FROM forge.payments p WHERE p.branch_id=$1 AND p.method=e.provider
        AND p.external_reference=e.payload_summary_json->>'externalRef'))
  SELECT (SELECT count(*)::int FROM failed) AS count,
    coalesce((SELECT jsonb_agg(f ORDER BY f."receivedAt" DESC,f.id)
      FROM (SELECT * FROM failed ORDER BY "receivedAt" DESC,id LIMIT $3) f),'[]') AS items`;

const jobsSql = `SELECT jsonb_agg(jsonb_build_object('job',h.job,'state',h.state,'lastSucceededAt',h."lastSucceededAt",
    'lastError',h."lastError") ORDER BY h.job) AS items
  FROM (${jobHealthSql} WHERE b.id=$1) h`;

/** All in one statement, so the bell costs one trip to the database. */
const alertsSql = `SELECT (SELECT row_to_json(r) FROM (${expiringSql}) r) AS expiring,
  (SELECT row_to_json(r) FROM (${overdueSql}) r) AS dues,
  (SELECT row_to_json(r) FROM (${inactiveSql}) r) AS access,
  (SELECT row_to_json(r) FROM (${failedSql}) r) AS failed,
  (${jobsSql}) AS jobs`;

type AlertRows = {
  expiring: { count: number; window_days: number; items: unknown[] };
  dues: { count: number; outstanding: number; items: unknown[] };
  access: { expired: number; frozen: number; none: number };
  failed: { count: number; items: unknown[] };
  jobs: JobHealth[] | null;
};

async function alerts(context: Context) {
  queryKeys(context, []);
  const b = sessionBranch(context);
  const today = gymDay(b.timeZone);
  const found = await context.db.one<AlertRows>(alertsSql, [b.id, today, SAMPLE, FAILED_PAYMENT_DAYS]);
  const { expiring, dues, access, failed, jobs } = found ?? {};
  const expired = access?.expired ?? 0;
  const frozen = access?.frozen ?? 0;
  const noPlan = access?.none ?? 0;
  return {
    gymDay: today,
    currency: b.currency,
    expiringPlans: {
      count: expiring?.count ?? 0,
      windowDays: expiring?.window_days ?? 14,
      items: expiring?.items ?? [],
    },
    overdueDues: {
      count: dues?.count ?? 0,
      outstandingMinor: dues?.outstanding ?? 0,
      items: dues?.items ?? [],
    },
    inactiveMembers: { count: expired + frozen + noPlan, expired, frozen, noPlan },
    failedPayments: { count: failed?.count ?? 0, days: FAILED_PAYMENT_DAYS, items: failed?.items ?? [] },
    backgroundJobs: { count: (jobs ?? []).filter((job) => job.state !== "ok").length, items: jobs ?? [] },
  };
}

export const alertRoutes: Route[] = [{ method: "GET", path: "/alerts", access: management, handler: alerts }];
