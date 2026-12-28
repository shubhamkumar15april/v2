import { escapeIdentifier, escapeLiteral } from "pg";
import { branch, sessionBranch } from "../services/branches";
import { throttle } from "./identity/credentials";
import { management, type Session } from "../domain/access";
import { CSV_BOM } from "../api/csv";
import { queryKeys, choice, day } from "../api/input";
import { addDays, gymDay } from "../domain/dates";
import { insightsFigures, type InsightsDay } from "../domain/insights";
import { audit } from "../services/audit";
import { tableReady } from "../services/table-ready";
import { invalid, Problem } from "../domain/problem";
import { identify, type Context, type Route } from "../api/context";
import {
  analyticsConfigured,
  analyticsDailyTotals,
  analyticsEnabled,
  analyticsMonthlyAccounts,
  analyticsWorkbook,
} from "../platform/analytics";
import { dayBook, monthlyAccounts } from "./account-reports";

const cashRollup = `
  SELECT coalesce((SELECT sum(amount_minor) FROM forge.payments WHERE branch_id=$1
    AND received_at >= ($2::timestamp AT TIME ZONE $4) AND received_at < (($3::date+1)::timestamp AT TIME ZONE $4)),0)::float8 AS "grossPaymentsMinor",
    coalesce((SELECT sum(amount_minor) FROM forge.refunds WHERE branch_id=$1
    AND created_at >= ($2::timestamp AT TIME ZONE $4) AND created_at < (($3::date+1)::timestamp AT TIME ZONE $4)),0)::float8 AS "refundsMinor"
`;

/** Rule-based counts of what needs attention on day `today` (a parameter's name) at branch $1. Always live. */
const attentionSql = (today: string) => `
      SELECT 'Rule-based operational attention checklist (no AI/ML predictions)' AS "ruleLabel",
        (SELECT count(*)::int FROM forge.maintenance_tasks WHERE branch_id=$1 AND status<>'done' AND due_on<${today}) AS "overdueMaintenanceCount",
        (SELECT count(*)::int FROM forge.reconciliation_incidents WHERE branch_id=$1 AND status='open') AS "openReconciliationIncidentsCount",
        (SELECT count(*)::int FROM forge.leads WHERE branch_id=$1 AND follow_up_on<=${today} AND stage NOT IN ('won','lost')) AS "dueLeadFollowUpsCount"`;

/**
 * Everything GET /insights/summary counts, day by day in one statement: $1 branch, $2 first day, $3 last day (today), $4 zone.
 *
 * With `rollups`, days that are over come from the daily summaries (analytics_daily) and the rest from the records, so
 * the cost does not grow with the period and the figures are still exact:
 * - `live_from` is the day of the last summary run, less 15 minutes for saves that were under way (the job's own
 *   overlap). That day and later ones are read from the records.
 * - `late` holds earlier days that got a record after that, such as a payment dated last week. They are read from the
 *   records too. The records are append-only, so nothing else can change a day that is over.
 * - Without a run in the last 7 days, the whole period is read from the records. So is a 7-day period: looking for late
 *   records costs more than it saves there.
 * - A branch that changes its time zone needs its summaries rebuilt (docs/architecture/analytics.md).
 *
 * For the planner: `BETWEEN … AND 'infinity'` says that few rows are newer, and no index can answer `day+0`, so it uses
 * the one on created_at. The late days are one array because it expected a thousand rows and compiled the statement.
 * Mirrored by `InsightsStore` in .NET.
 */
const insightsSql = (rollups: boolean) => `
  WITH run AS MATERIALIZED (
    SELECT ${
      rollups
        ? `(SELECT watermark-interval '15 minutes' FROM forge.analytics_rollup_state
      WHERE branch_id=$1 AND watermark>now()-interval '7 days')`
        : "NULL::timestamptz"
    } AS since
  ), span AS (
    SELECT since, coalesce(least(greatest((since AT TIME ZONE $4)::date,$2::date),$3::date),$2::date) AS live_from FROM run
  ), late AS MATERIALIZED (SELECT coalesce(array_agg(DISTINCT day),'{}') AS days FROM (
    SELECT (y.received_at AT TIME ZONE $4)::date AS day FROM span, forge.payments y
      WHERE y.branch_id=$1 AND y.created_at BETWEEN span.since AND 'infinity'
    UNION ALL SELECT e.expense_date FROM span, forge.expenses e
      WHERE e.branch_id=$1 AND e.created_at BETWEEN span.since AND 'infinity'
    UNION ALL SELECT v.gym_day FROM span, forge.attendance v
      WHERE v.branch_id=$1 AND v.created_at BETWEEN span.since AND 'infinity'
  ) x WHERE day+0>=$2::date AND day+0<(SELECT live_from FROM span)), live AS (
    SELECT live_from AS from_day,$3::date AS to_day FROM span UNION ALL SELECT day,day FROM late, unnest(days) day
  ), parts AS (
    SELECT x.* FROM (
      SELECT from_day,to_day,from_day::timestamp AT TIME ZONE $4 AS lo,(to_day+1)::timestamp AT TIME ZONE $4 AS hi FROM live) l
    CROSS JOIN LATERAL (
      SELECT (received_at AT TIME ZONE $4)::date AS day,sum(amount_minor) AS payments,0 AS refunds,0 AS expenses,0 AS visits
        FROM forge.payments WHERE branch_id=$1 AND received_at>=l.lo AND received_at<l.hi GROUP BY 1
      UNION ALL SELECT (created_at AT TIME ZONE $4)::date,0,sum(amount_minor),0,0
        FROM forge.refunds WHERE branch_id=$1 AND created_at>=l.lo AND created_at<l.hi GROUP BY 1
      UNION ALL SELECT expense_date,0,0,sum(amount_minor),0
        FROM forge.expenses WHERE branch_id=$1 AND expense_date BETWEEN l.from_day AND l.to_day GROUP BY 1
      UNION ALL SELECT gym_day,0,0,0,count(*)
        FROM forge.attendance WHERE branch_id=$1 AND gym_day BETWEEN l.from_day AND l.to_day GROUP BY 1
    ) x${
      rollups
        ? `
    UNION ALL
    SELECT day,gross_payments_minor,refunds_minor,expenses_minor,check_ins
    FROM forge.analytics_daily WHERE branch_id=$1 AND day>=$2::date AND day<(SELECT live_from FROM span)
      AND day<>ALL((SELECT days FROM late)::date[])`
        : ""
    }
  )
  SELECT coalesce((SELECT json_agg(json_build_object('day',day,'payments',payments,'refunds',refunds,'expenses',expenses,'visits',visits) ORDER BY day)
      FROM (SELECT day,sum(payments) AS payments,sum(refunds) AS refunds,sum(expenses) AS expenses,sum(visits) AS visits
        FROM parts GROUP BY day) d),'[]') AS days,
    (SELECT row_to_json(a) FROM (${attentionSql("$3::date")}) a) AS attention
`;

/** The first day of the financial year that `day` falls in. Only this period needs more of the branch than the session has. */
async function financialYearStart(context: Context, day: string): Promise<string> {
  const { financialYearStartMonth: month } = await branch(context);
  const year = +day.slice(0, 4) - (+day.slice(5, 7) < month ? 1 : 0);
  return `${year}-${String(month).padStart(2, "0")}-01`;
}

async function insights(context: Context) {
  queryKeys(context, ["period"]);
  const b = sessionBranch(context);
  const period = choice(context.query.get("period") || "30d", "period", ["7d", "30d", "90d", "ytd"]);
  const toDay = gymDay(b.timeZone);
  const fromDay = period === "ytd" ? await financialYearStart(context, toDay) : addDays(toDay, 1 - parseInt(period));
  if (analyticsEnabled("insights")) {
    // ADR 0009: served from the daily rollups by the analytics service; any failure falls through to SQL.
    const rollup = await analyticsDailyTotals(identify(context), fromDay, toDay, context.traceId);
    if (rollup) {
      return {
        period,
        fromDay,
        toDay,
        currency: b.currency,
        grossPaymentsMinor: rollup.grossPaymentsMinor,
        refundsMinor: rollup.refundsMinor,
        netCashCollectedMinor: rollup.grossPaymentsMinor - rollup.refundsMinor,
        netExpensesMinor: rollup.netExpensesMinor,
        checkInsCount: rollup.checkInsCount,
        attendanceSeries: rollup.attendanceSeries,
        source: "payments, refunds, expenses, attendance",
        limitations: `As recorded in Forge; excludes external bank reconciliation. From analytics rollups refreshed at ${rollup.rolledUpAt}.`,
        attention: await context.db.one(attentionSql("$2::date"), [b.id, toDay]),
      };
    }
  }
  // One statement for the period and the one before it. A financial year is not compared: it would read two years.
  const previousFrom = period === "ytd" ? null : addDays(fromDay, -parseInt(period));
  const counted = await context.db.one<{ days: InsightsDay[]; attention: unknown }>(
    insightsSql(period !== "7d" && (await tableReady(context, "forge.analytics_rollup_state"))),
    [b.id, previousFrom ?? fromDay, toDay, b.timeZone],
  );
  return {
    period,
    fromDay,
    toDay,
    currency: b.currency,
    ...insightsFigures(counted?.days ?? [], fromDay, previousFrom),
    source: "payments, refunds, expenses, attendance",
    limitations: "As recorded in Forge; excludes external bank reconciliation.",
    attention: counted?.attention,
  };
}

/** Excel for Accounts by month, made by the analytics service. The other reports name people, whom it may not see. */
async function workbook(context: Context, actor: Session, name: string | undefined, from: string, to: string) {
  if (name !== "monthly_accounts") invalid("Excel is only available for Accounts by month.");
  const file = await analyticsWorkbook(actor, from, to, context.traceId);
  if (!file) {
    throw new Problem(
      503,
      "service-unavailable",
      "The Excel file is not available right now. Download the CSV file instead.",
    );
  }
  await audit(context, "report.exported", "report", name, { format: "xlsx" });
  const headers = new Headers(context.headers);
  headers.set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  headers.set("Content-Disposition", `attachment; filename="forge-monthly-accounts-${from}-to-${to}.xlsx"`);
  return new Response(file, { headers });
}

type ReportRow = Record<string, unknown>;
type Report = {
  sql: string;
  values: unknown[];
  columns: string[];
  keys: string[];
  filename: string;
  extra: ReportRow;
  array?: string;
  /** Total name in the JSON answer → the row field it adds up. */
  totals?: Record<string, string>;
  /** Counts the rows without building them: for reports with a row for every visit, booking or payment. */
  count?: string;
};

async function report(context: Context) {
  queryKeys(context, ["from", "to", "format"]);
  const actor = identify(context);
  const b = await branch(context);
  await throttle(context, "reports-read", actor.userId, 10, "global");
  const today = gymDay(b.timeZone);
  const from = context.query.has("from") ? day(context.query.get("from"), "from") : addDays(today, -29);
  const to = context.query.has("to") ? day(context.query.get("to"), "to") : today;
  if (to < from) invalid("'to' must be greater than or equal to 'from'.");
  const format = choice(context.query.get("format") || "json", "format", ["json", "csv", "xlsx"]);
  if ((Date.parse(to) - Date.parse(from)) / 86_400_000 > 731) {
    invalid("Reports support a maximum window of 731 days per request.");
  }
  const name = context.params.name;
  if (format === "xlsx") return workbook(context, actor, name, from, to);
  const temporal = { timeZone: b.timeZone, from, to };
  const period = [b.id, from, to];
  let config: Report;
  switch (name) {
    case "cash_summary": {
      const rollup = await context.db.one<{ grossPaymentsMinor: number; refundsMinor: number }>(cashRollup, [
        ...period,
        b.timeZone,
      ]);
      const grossPaymentsMinor = rollup?.grossPaymentsMinor ?? 0;
      const refundsMinor = rollup?.refundsMinor ?? 0;
      config = {
        sql: `SELECT 'payment' AS kind,id,amount_minor::float8 AS "amountMinor",method,received_at AS timestamp,${format === "csv" ? "currency" : "NULL::text AS currency"}
          FROM forge.payments WHERE branch_id=$1 AND received_at >= ($2::timestamp AT TIME ZONE $4)
            AND received_at < (($3::date+1)::timestamp AT TIME ZONE $4)
          ${
            format === "csv"
              ? `UNION ALL SELECT 'refund',id,-amount_minor::float8,reason,created_at,$5::text FROM forge.refunds
            WHERE branch_id=$1 AND created_at >= ($2::timestamp AT TIME ZONE $4) AND created_at < (($3::date+1)::timestamp AT TIME ZONE $4)`
              : ""
          }
          ORDER BY kind,timestamp,id`,
        count: `SELECT count(*) FROM forge.payments WHERE branch_id=$1 AND received_at >= ($2::timestamp AT TIME ZONE $4)
          AND received_at < (($3::date+1)::timestamp AT TIME ZONE $4)`,
        values: [...period, b.timeZone, ...(format === "csv" ? [b.currency] : [])],
        columns: ["type", "id", "amount_minor", "currency", "method_or_reason", "timestamp"],
        keys: ["kind", "id", "amountMinor", "currency", "method", "timestamp"],
        filename: `forge-cash-summary-${from}.csv`,
        extra: {
          ...temporal,
          currency: b.currency,
          grossPaymentsMinor,
          refundsMinor,
          netCashMinor: grossPaymentsMinor - refundsMinor,
        },
      };
      break;
    }
    case "outstanding_balances":
      config = {
        sql: `SELECT i.id,i.number,i.member_id AS "memberId",i.due_date AS "dueDate",i.total_minor::float8 AS "totalMinor",
          (i.total_minor-a.net)::float8 AS "outstandingMinor",i.currency FROM forge.invoices i
          CROSS JOIN LATERAL (SELECT coalesce(sum(amount_minor),0) AS net FROM forge.payment_allocations WHERE invoice_id=i.id) a
          WHERE i.branch_id=$1 AND i.status IN ('open','partially_paid') AND i.total_minor>a.net ORDER BY i.due_date,i.id`,
        values: [b.id],
        columns: ["invoice_number", "member_id", "due_date", "total_minor", "outstanding_minor", "currency"],
        keys: ["number", "memberId", "dueDate", "totalMinor", "outstandingMinor", "currency"],
        filename: "forge-outstanding-balances.csv",
        extra: { timeZone: b.timeZone, currency: b.currency },
        totals: { totalOutstandingMinor: "outstandingMinor" },
      };
      break;
    case "lead_funnel": {
      // F-16 (owner decision): leads created and activities logged inside the From–To window (branch-local days),
      // like the other reports. Each lead is counted at its current stage.
      const counts = await context.db.one<{ count: number }>(
        `SELECT count(*)::int AS count FROM forge.lead_activities WHERE branch_id=$1
          AND occurred_at >= ($2::timestamp AT TIME ZONE $4) AND occurred_at < (($3::date+1)::timestamp AT TIME ZONE $4)`,
        [...period, b.timeZone],
      );
      config = {
        sql: `SELECT stage,count(*)::int AS count FROM forge.leads WHERE branch_id=$1
          AND created_at >= ($2::timestamp AT TIME ZONE $4) AND created_at < (($3::date+1)::timestamp AT TIME ZONE $4)
          GROUP BY stage ORDER BY stage`,
        values: [...period, b.timeZone],
        columns: ["stage", "count"],
        keys: ["stage", "count"],
        filename: `forge-lead-funnel-${from}-to-${to}.csv`,
        extra: { activitiesCount: counts?.count ?? 0 },
        array: "stages",
      };
      break;
    }
    case "membership_status":
      config = {
        // The rule of member_access_status() in one pass over the branch, instead of one call for each member.
        sql: `SELECT m.id,m.member_code AS "memberCode",m.first_name||' '||m.last_name AS name,
        CASE
          WHEN bool_or(s.status='active' AND s.start_date<=$2::date AND s.end_date+grace.days>=$2::date) THEN 'active'
          WHEN bool_or(s.status='frozen') THEN 'frozen'
          WHEN bool_or(s.status='scheduled' AND s.start_date>$2::date) THEN 'scheduled'
          WHEN count(s.id)>0 THEN 'expired'
          ELSE 'none' END AS "accessStatus"
        FROM forge.members m
        CROSS JOIN (SELECT greatest(coalesce((SELECT (value->>'graceDays')::int FROM forge.settings
          WHERE branch_id=$1 AND key='policies'),0),0) AS days) grace
        LEFT JOIN forge.memberships s ON s.branch_id=m.branch_id AND s.member_id=m.id
        WHERE m.branch_id=$1 AND m.status<>'anonymized'
        GROUP BY m.id,m.member_code,m.first_name,m.last_name ORDER BY m.member_code,m.id`,
        count: "SELECT count(*) FROM forge.members WHERE branch_id=$1 AND status<>'anonymized'",
        values: [b.id, today],
        columns: ["member_code", "member_name", "access_status"],
        keys: ["memberCode", "name", "accessStatus"],
        filename: `forge-membership-status-${today}.csv`,
        extra: { timeZone: b.timeZone, asOf: today },
      };
      break;
    case "renewals":
      config = {
        sql: `SELECT s.id AS "membershipId",m.id AS "memberId",m.member_code AS "memberCode",
        m.first_name||' '||m.last_name AS "memberName",s.end_date AS "endDate",s.status
        FROM forge.memberships s JOIN forge.members m ON m.id=s.member_id AND m.branch_id=s.branch_id
        WHERE s.branch_id=$1 AND m.status<>'anonymized' AND s.status IN ('active','expired')
          AND s.cancel_effective_date IS NULL
          AND s.end_date BETWEEN $2::date - coalesce((SELECT (value->>'renewalWindowDays')::int FROM forge.settings WHERE branch_id=$1 AND key='policies'),14) AND $2::date + coalesce((SELECT (value->>'renewalWindowDays')::int FROM forge.settings WHERE branch_id=$1 AND key='policies'),14)
        ORDER BY s.end_date,s.id`,
        values: [b.id, today],
        columns: ["member_code", "member_name", "end_date", "status"],
        keys: ["memberCode", "memberName", "endDate", "status"],
        filename: `forge-renewals-${today}.csv`,
        extra: { timeZone: b.timeZone },
      };
      break;
    case "attendance":
      config = {
        sql: `SELECT a.id,m.member_code AS "memberCode",m.first_name||' '||m.last_name AS "memberName",
        a.gym_day AS "gymDay",a.source,a.checked_in_at AS "checkedInAt"
        FROM forge.attendance a JOIN forge.members m ON m.id=a.member_id AND m.branch_id=a.branch_id
        WHERE a.branch_id=$1 AND a.gym_day BETWEEN $2 AND $3 ORDER BY a.checked_in_at DESC,a.id`,
        count: "SELECT count(*) FROM forge.attendance WHERE branch_id=$1 AND gym_day BETWEEN $2 AND $3",
        values: period,
        columns: ["member_code", "member_name", "gym_day", "source", "checked_in_at"],
        keys: ["memberCode", "memberName", "gymDay", "source", "checkedInAt"],
        filename: `forge-attendance-${from}-to-${to}.csv`,
        extra: temporal,
      };
      break;
    case "class_bookings":
      config = {
        sql: `SELECT b.id,c.name AS "className",c.starts_at AS "startsAt",m.member_code AS "memberCode",
        m.first_name||' '||m.last_name AS "memberName",b.status FROM forge.bookings b
        JOIN forge.classes c ON c.id=b.class_id AND c.branch_id=b.branch_id
        JOIN forge.members m ON m.id=b.member_id AND m.branch_id=b.branch_id
        WHERE b.branch_id=$1 AND c.starts_at >= ($2::timestamp AT TIME ZONE $4)
          AND c.starts_at < (($3::date+1)::timestamp AT TIME ZONE $4) ORDER BY c.starts_at,b.id`,
        count: `SELECT count(*) FROM forge.bookings b JOIN forge.classes c ON c.id=b.class_id AND c.branch_id=b.branch_id
          WHERE b.branch_id=$1 AND c.starts_at >= ($2::timestamp AT TIME ZONE $4)
            AND c.starts_at < (($3::date+1)::timestamp AT TIME ZONE $4)`,
        values: [...period, b.timeZone],
        columns: ["class_name", "starts_at", "member_code", "member_name", "status"],
        keys: ["className", "startsAt", "memberCode", "memberName", "status"],
        filename: `forge-class-bookings-${from}-to-${to}.csv`,
        extra: temporal,
      };
      break;
    case "expenses":
      config = {
        sql: `SELECT id,category,amount_minor::float8 AS "amountMinor",currency,expense_date AS "expenseDate",
        supplier,reference,reverses_expense_id AS "reversesExpenseId",reversal_reason AS "reversalReason"
        FROM forge.expenses WHERE branch_id=$1 AND expense_date BETWEEN $2 AND $3 ORDER BY expense_date,id`,
        values: period,
        columns: [
          "id",
          "category",
          "amount_minor",
          "currency",
          "expense_date",
          "supplier",
          "reference",
          "reverses_expense_id",
          "reversal_reason",
        ],
        keys: [
          "id",
          "category",
          "amountMinor",
          "currency",
          "expenseDate",
          "supplier",
          "reference",
          "reversesExpenseId",
          "reversalReason",
        ],
        filename: `forge-expenses-${from}-to-${to}.csv`,
        extra: { timeZone: b.timeZone, currency: b.currency },
        totals: { netExpensesMinor: "amountMinor" },
      };
      break;
    case "monthly_accounts": {
      // From the rollups when they are on; any failure falls back to the ledgers, with the same figures. An answer also
      // shows that the Excel file can be made now, so it is asked for whenever the service is set up.
      const answer = analyticsConfigured() ? await analyticsMonthlyAccounts(actor, from, to, context.traceId) : null;
      const rollup = analyticsEnabled("insights") ? answer : null;
      config = {
        ...monthlyAccounts(
          { branchId: b.id, from, to, timeZone: b.timeZone, currency: b.currency, csv: format === "csv" },
          rollup?.facts ?? null,
        ),
        extra: {
          ...temporal,
          currency: b.currency,
          ...(rollup ? { rolledUpAt: rollup.rolledUpAt } : {}),
          excelAvailable: answer !== null,
        },
      };
      break;
    }
    case "day_book":
      config = {
        ...dayBook({ branchId: b.id, from, to, timeZone: b.timeZone, currency: b.currency, csv: format === "csv" }),
        extra: { ...temporal, currency: b.currency },
      };
      break;
    default:
      invalid("Unknown report.");
  }
  if (!name) invalid("Unknown report.");
  if (format === "csv") {
    await audit(context, "report.exported", "report", name, { format });
    // COPY streams database-formatted CSV without reading the entire report into the Worker.
    // pg's quoting helpers escape all literals and identifiers before constructing COPY.
    const query = config.sql.replace(/\$(\d+)/g, (match, digit: string) => {
      const value = config.values[Number(digit) - 1];
      if (typeof value !== "string") throw new Error(`Unexpected report parameter ${match}`);
      return escapeLiteral(value);
    });
    const columns = config.keys.map((key, i) => {
      const value = `r.${escapeIdentifier(key)}`;
      const title = config.columns[i];
      if (!title) throw new Error("Missing report column name");
      return `CASE WHEN pg_typeof(${value}) IN ('text'::regtype,'varchar'::regtype)
        AND (regexp_replace(${value}::text, '^\ufeff+', '') ~ '^[[:space:]]*[=+@-]' OR ${value}::text ~ '^[\t\r]') THEN ''''||${value}::text
        ELSE ${value}::text END AS ${escapeIdentifier(title)}`;
    });
    const headers = new Headers(context.headers);
    headers.set("Content-Type", "text/csv; charset=utf-8");
    headers.set("Content-Disposition", `attachment; filename="${config.filename}"`);
    const mark = new TransformStream<Uint8Array, Uint8Array>({
      start: (controller) => controller.enqueue(new TextEncoder().encode(CSV_BOM)),
    });
    const stream = context.db.copy(`COPY (SELECT ${columns.join(",")} FROM (${query}) r)
      TO STDOUT WITH (FORMAT CSV, HEADER TRUE, FORCE_QUOTE *)`);
    return new Response(stream.pipeThrough(mark), { headers });
  }
  const aggregate = Object.entries(config.totals ?? {})
    .map(([total, key]) => `,${escapeLiteral(total)},coalesce(sum(r.${escapeIdentifier(key)}),0)`)
    .join("");
  const row = await context.db.one<{ response: string; count: number }>(
    `
    WITH ${config.count ? "" : `full_rows AS (${config.sql}),`}
         capped AS (SELECT * FROM ${config.count ? `(${config.sql}) r` : "full_rows"} LIMIT 2000)
    SELECT (jsonb_build_object('${config.array ?? "rows"}',coalesce((SELECT jsonb_agg(
      ${name === "cash_summary" ? "to_jsonb(c)-'currency'" : "to_jsonb(c)"}) FROM capped c),'[]')${aggregate}) || $${config.values.length + 1}::jsonb)::text AS response,
      ${config.count ? `(${config.count})::int AS count` : "count(*)::int AS count FROM full_rows r"}
  `,
    [...config.values, JSON.stringify({ report: name, ...config.extra })],
  );
  await audit(context, "report.exported", "report", name, { format, rowCount: row?.count ?? 0 });
  const headers = new Headers(context.headers);
  headers.set("Content-Type", "application/json");
  return new Response(row?.response, { headers });
}

export const reportRoutes: Route[] = [
  { method: "GET", path: "/insights/summary", access: management, handler: insights },
  { method: "GET", path: "/reports/{name}", access: management, handler: report },
];
