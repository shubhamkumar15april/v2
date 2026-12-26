import { escapeIdentifier, escapeLiteral } from "pg";
import { branch } from "./branches";
import { throttle } from "./identity/credentials";
import { management, type Session } from "../domain/access";
import { CSV_BOM } from "../api/csv";
import { queryKeys, choice, day } from "../api/input";
import { addDays, gymDay } from "../domain/dates";
import { audit } from "../services/audit";
import { invalid, Problem } from "../api/problem";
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

/** Rule-based counts of items needing attention today (always live, also when the totals come from the rollups). */
async function attention(context: Context, branchId: string, today: string) {
  return context.db.one(
    `
      SELECT 'Rule-based operational attention checklist (no AI/ML predictions)' AS "ruleLabel",
        (SELECT count(*)::int FROM forge.maintenance_tasks WHERE branch_id=$1 AND status<>'done' AND due_on<$2) AS "overdueMaintenanceCount",
        (SELECT count(*)::int FROM forge.reconciliation_incidents WHERE branch_id=$1 AND status='open') AS "openReconciliationIncidentsCount",
        (SELECT count(*)::int FROM forge.leads WHERE branch_id=$1 AND follow_up_on<=$2 AND stage NOT IN ('won','lost')) AS "dueLeadFollowUpsCount"
    `,
    [branchId, today],
  );
}

async function insights(context: Context) {
  queryKeys(context, ["period"]);
  const b = await branch(context);
  const period = choice(context.query.get("period") || "30d", "period", ["7d", "30d", "90d", "ytd"]);
  const toDay = gymDay(b.timeZone);
  const year = +toDay.slice(0, 4) - (+toDay.slice(5, 7) < b.financialYearStartMonth ? 1 : 0);
  const fromDay =
    period === "ytd"
      ? `${year}-${String(b.financialYearStartMonth).padStart(2, "0")}-01`
      : addDays(toDay, 1 - parseInt(period));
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
        attention: await attention(context, b.id, toDay),
      };
    }
  }
  const totals = await context.db.one<{ grossPaymentsMinor: number; refundsMinor: number }>(cashRollup, [
    b.id,
    fromDay,
    toDay,
    b.timeZone,
  ]);
  const attendanceSeries = await context.db.rows<{ day: string; count: number }>(
    `
    SELECT gym_day AS day,count(*)::int AS count FROM forge.attendance WHERE branch_id=$1 AND gym_day BETWEEN $2 AND $3
    GROUP BY gym_day ORDER BY gym_day
  `,
    [b.id, fromDay, toDay],
  );
  const expense = await context.db.one<{ amount: number }>(
    "SELECT coalesce(sum(amount_minor),0)::float8 AS amount FROM forge.expenses WHERE branch_id=$1 AND expense_date BETWEEN $2 AND $3",
    [b.id, fromDay, toDay],
  );
  const grossPaymentsMinor = totals?.grossPaymentsMinor ?? 0;
  const refundsMinor = totals?.refundsMinor ?? 0;
  return {
    period,
    fromDay,
    toDay,
    currency: b.currency,
    grossPaymentsMinor,
    refundsMinor,
    netCashCollectedMinor: grossPaymentsMinor - refundsMinor,
    netExpensesMinor: expense?.amount ?? 0,
    checkInsCount: attendanceSeries.reduce((sum, point) => sum + point.count, 0),
    attendanceSeries,
    source: "payments, refunds, expenses, attendance",
    limitations: "As recorded in Forge; excludes external bank reconciliation.",
    attention: await attention(context, b.id, toDay),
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
          WHERE i.branch_id=$1 AND i.status<>'void' AND i.total_minor>a.net ORDER BY i.due_date,i.id`,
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
    WITH full_rows AS (${config.sql}),
         capped AS (SELECT * FROM full_rows LIMIT 2000)
    SELECT (jsonb_build_object('${config.array ?? "rows"}',coalesce((SELECT jsonb_agg(
      ${name === "cash_summary" ? "to_jsonb(c)-'currency'" : "to_jsonb(c)"}) FROM capped c),'[]')${aggregate}) || $${config.values.length + 1}::jsonb)::text AS response,
      count(*)::int AS count FROM full_rows r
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
