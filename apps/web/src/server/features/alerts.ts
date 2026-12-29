// Owner and manager alerts (round 14): plan expiries, overdue dues, members without an active plan and payment
// events that failed or could not be matched, and whether the daily jobs ran. Read-only; every figure is branch-scoped and computed on request from
// the same tables the screens they link to read, so the bell, the dashboard and those screens agree.
import { sessionBranch } from "../services/branches";
import { management } from "../domain/access";
import { queryKeys } from "../api/input";
import { identify, type Context, type Route } from "../api/context";
import { can } from "../domain/permissions";
import { tableReady } from "../services/table-ready";
import { approvalsReader, approvalsReady, approvalsSql } from "../services/approvals";
import { gymDay } from "../domain/dates";
import { jobHealthSql, type JobHealth } from "../services/job-health";
import { allocatedSql, overdueSql } from "../services/balance-rules";
import { endingSoonSql, renewalWindowSql } from "../services/renewal-rules";
import { branchMemberStatusSql } from "./member-status";

/** Items listed per alert; the counts are always complete. */
const SAMPLE = 5;
/** Payment events older than this are not alerted on (they stay on Payments → Online payments). */
const FAILED_PAYMENT_DAYS = 7;
/** Locked accounts and new Owners are news for this long; the audit log keeps them. */
const ACCOUNT_DAYS = 2;
/** So are desks that closed short of cash. */
const CASH_DAYS = 7;

// Parameters of all four: $1 branch, $2 today, $3 items to list, $4 days of failed payments.

// Active memberships ending inside the renewal window that nobody has renewed or cancelled yet.
const expiringSql = `WITH due AS (
    SELECT s.id AS "membershipId",s.member_id AS "memberId",m.member_code AS "memberCode",
      trim(m.first_name||' '||m.last_name) AS "memberName",p.name AS "planName",s.end_date::text AS "endDate"
    FROM forge.memberships s
    JOIN forge.members m ON m.id=s.member_id AND m.branch_id=s.branch_id
    JOIN forge.plan_versions v ON v.id=s.plan_version_id
    JOIN forge.plans p ON p.id=v.plan_id
    WHERE s.branch_id=$1 AND ${endingSoonSql({ plan: "s", today: "$2::date" })})
  SELECT (SELECT count(*)::int FROM due) AS count, ${renewalWindowSql()} AS window_days,
    coalesce((SELECT jsonb_agg(d ORDER BY d."endDate",d."membershipId")
      FROM (SELECT * FROM due ORDER BY "endDate","membershipId" LIMIT $3) d),'[]') AS items`;

// Unpaid invoices past their due date (same rule as the overdue reminder run).
const overdueAlertSql = `WITH overdue AS (
    SELECT i.id AS "invoiceId",i.number AS "invoiceNumber",i.member_id AS "memberId",m.member_code AS "memberCode",
      trim(m.first_name||' '||m.last_name) AS "memberName",i.due_date::text AS "dueDate",
      (i.total_minor-alloc.net)::float8 AS "outstandingMinor",i.currency
    FROM forge.invoices i
    JOIN forge.members m ON m.id=i.member_id AND m.branch_id=i.branch_id
    CROSS JOIN LATERAL (SELECT ${allocatedSql()} AS net) alloc
    WHERE i.branch_id=$1 AND ${overdueSql("$2::date", "alloc.net")}
      AND m.status<>'anonymized')
  SELECT (SELECT count(*)::int FROM overdue) AS count,
    (SELECT coalesce(sum("outstandingMinor"),0)::float8 FROM overdue) AS outstanding,
    coalesce((SELECT jsonb_agg(o ORDER BY o."dueDate",o."invoiceId")
      FROM (SELECT * FROM overdue ORDER BY "dueDate","invoiceId" LIMIT $3) o),'[]') AS items`;

// Members without a plan covering today, by the access status the Members list filters on.
const inactiveSql = `SELECT count(*) FILTER (WHERE a.status='expired')::int AS expired,
    count(*) FILTER (WHERE a.status='frozen')::int AS frozen,
    count(*) FILTER (WHERE a.status='none')::int AS none
  FROM (${branchMemberStatusSql}) a`;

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

// What waits for the reader's approval ($5 to $7 as in approvalsSql, whose branch is $1 here).
const waitingSql = `WITH waiting AS (
    SELECT a.id,a.kind,a."amountMinor",a.currency,a."createdAt",a."requestedByName"
    FROM (${approvalsSql.replace(/\$([1-4])/g, (_, n: string) => ["$6", "$1", "$5", "$7"][Number(n) - 1]!)}) a
    WHERE a."canApprove")
  SELECT (SELECT count(*)::int FROM waiting) AS count,
    coalesce((SELECT jsonb_agg(w ORDER BY w."createdAt",w.id)
      FROM (SELECT * FROM waiting ORDER BY "createdAt",id LIMIT $3) w),'[]') AS items`;

// Cash desks closed with less money than there should have been.
const shortagesSql = `WITH short AS (
    SELECT c.id,c.closed_at AS "closedAt",(-c.variance_minor)::float8 AS "shortMinor",
      u.display_name AS "closedByName"
    FROM forge.cash_sessions c LEFT JOIN forge.users u ON u.id=c.closed_by
    WHERE c.branch_id=$1 AND c.status='closed' AND c.variance_minor<0
      AND c.closed_at>=now()-make_interval(days=>${CASH_DAYS}))
  SELECT (SELECT count(*)::int FROM short) AS count,
    coalesce((SELECT jsonb_agg(s ORDER BY s."closedAt" DESC,s.id)
      FROM (SELECT * FROM short ORDER BY "closedAt" DESC,id LIMIT $3) s),'[]') AS items`;

// Accounts locked after wrong passwords or codes, people who became an Owner or the Head, whether somebody gave them the
// role or they accepted an invitation to it, and changed safety rules. Such a change is kept in the log of the branch
// its author was working in, so whoever may read every log ($8, the organization) hears of it in any branch. Only then is
// the branch's organization read: a database without the newest updates has none.
const accountsSql = (everyLog: boolean) => `WITH seen AS (
    SELECT e.id,CASE e.action WHEN 'invitation.accepted' THEN 'role.assigned' ELSE e.action END AS action,
      e.occurred_at AS "occurredAt",u.display_name AS "personName",e.ip_address AS "ipAddress",
      e.metadata->>'role' AS role
    FROM forge.audit_events e LEFT JOIN forge.users u
      ON u.id=CASE WHEN e.action IN ('invitation.accepted','organization.rule_changed') THEN e.actor_user_id
        ELSE e.entity_id END
    WHERE ${everyLog ? "e.branch_id=ANY(ARRAY(SELECT b.id FROM forge.branches b WHERE b.organization_id=$8))" : "e.branch_id=$1"} AND e.occurred_at>=now()-make_interval(days=>${ACCOUNT_DAYS})
      AND ((e.action IN ('auth.sign_in_failed','auth.step_up_failed') AND e.metadata->>'locked'='true')
        OR (e.action IN ('role.assigned','invitation.accepted') AND e.metadata->>'role' IN ('org_head','owner'))
        OR e.action='organization.rule_changed'))
  SELECT (SELECT count(*)::int FROM seen) AS count,
    coalesce((SELECT jsonb_agg(s ORDER BY s."occurredAt" DESC,s.id)
      FROM (SELECT * FROM seen ORDER BY "occurredAt" DESC,id LIMIT $3) s),'[]') AS items`;
const nothing = "SELECT 0 AS count,'[]'::jsonb AS items";

/** All in one statement, so the bell costs one trip to the database. */
const alertsSql = (parts: {
  approvals: boolean;
  accounts: boolean;
  everyLog: boolean;
  cashDesk: boolean;
}) => `SELECT (SELECT row_to_json(r) FROM (${expiringSql}) r) AS expiring,
  (SELECT row_to_json(r) FROM (${overdueAlertSql}) r) AS dues,
  (SELECT row_to_json(r) FROM (${inactiveSql}) r) AS access,
  (SELECT row_to_json(r) FROM (${failedSql}) r) AS failed,
  (SELECT row_to_json(r) FROM (${parts.approvals ? waitingSql : nothing}) r) AS approvals,
  (SELECT row_to_json(r) FROM (${parts.cashDesk ? shortagesSql : nothing}) r) AS shortages,
  (SELECT row_to_json(r) FROM (${parts.accounts ? accountsSql(parts.everyLog) : nothing}) r) AS accounts,
  (${jobsSql}) AS jobs,$5::text AS reader,$6::text AS organization,$7::text[] AS kinds,$8::text AS everywhere`;

type AlertRows = {
  expiring: { count: number; window_days: number; items: unknown[] };
  dues: { count: number; outstanding: number; items: unknown[] };
  access: { expired: number; frozen: number; none: number };
  failed: { count: number; items: unknown[] };
  approvals: { count: number; items: unknown[] };
  shortages: { count: number; items: unknown[] };
  accounts: { count: number; items: unknown[] };
  jobs: JobHealth[] | null;
};

async function alerts(context: Context) {
  queryKeys(context, []);
  const b = sessionBranch(context);
  const today = gymDay(b.timeZone);
  const session = identify(context);
  // Only for those who can do something about it.
  const [organizationId, , reader, kinds] = approvalsReader(context);
  const approvals = await approvalsReady(context);
  const accounts = can(session, "audit.read");
  const everyLog = Boolean(organizationId && session.everywhere?.has("audit.read"));
  const cashDesk = await tableReady(context, "forge.cash_sessions");
  const found = await context.db.one<AlertRows>(alertsSql({ approvals, accounts, everyLog, cashDesk }), [
    b.id,
    today,
    SAMPLE,
    FAILED_PAYMENT_DAYS,
    reader,
    organizationId,
    kinds,
    everyLog ? organizationId : null,
  ]);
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
    approvals: { count: found?.approvals?.count ?? 0, items: found?.approvals?.items ?? [] },
    cashShortages: { count: found?.shortages?.count ?? 0, days: CASH_DAYS, items: found?.shortages?.items ?? [] },
    accountSecurity: { count: found?.accounts?.count ?? 0, days: ACCOUNT_DAYS, items: found?.accounts?.items ?? [] },
    backgroundJobs: { count: (jobs ?? []).filter((job) => job.state !== "ok").length, items: jobs ?? [] },
  };
}

export const alertRoutes: Route[] = [{ method: "GET", path: "/alerts", access: management, handler: alerts }];
