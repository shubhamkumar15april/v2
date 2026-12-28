using System.Data.Common;
using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Modules.Reports.Application.Insights;

namespace Forge.Modules.Reports.Infrastructure;

/// <summary>SQL from reports.ts (insights). Day boundaries use the branch time zone.</summary>
internal sealed class InsightsStore(ISqlExecutor sql) : IInsightsStore
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private const string AttentionCounts = """
        SELECT 'Rule-based operational attention checklist (no AI/ML predictions)' AS "ruleLabel",
          (SELECT count(*)::int FROM forge.maintenance_tasks WHERE branch_id=$1 AND status<>'done' AND due_on<day.today) AS "overdueMaintenanceCount",
          (SELECT count(*)::int FROM forge.reconciliation_incidents WHERE branch_id=$1 AND status='open') AS "openReconciliationIncidentsCount",
          (SELECT count(*)::int FROM forge.leads WHERE branch_id=$1 AND follow_up_on<=day.today AND stage NOT IN ('won','lost')) AS "dueLeadFollowUpsCount"
        """;

    private const string AttentionSql = AttentionCounts + " FROM (SELECT $2::date AS today) day";

    /// <summary>
    /// $1 branch, $2 first day, $3 last day (today), $4 time zone. Days before the last summary run come from
    /// analytics_daily, except those that got a record afterwards; insightsSql in reports.ts explains each part.
    /// </summary>
    private static readonly string RollupSql = Totals(
        """
        (SELECT watermark-interval '15 minutes' FROM forge.analytics_rollup_state
          WHERE branch_id=$1 AND watermark>now()-interval '7 days')
        """,
        """
        UNION ALL
        SELECT day,gross_payments_minor,refunds_minor,expenses_minor,check_ins
        FROM forge.analytics_daily WHERE branch_id=$1 AND day>=$2::date AND day<(SELECT live_from FROM span)
          AND day<>ALL((SELECT days FROM late)::date[])
        """);

    /// <summary>The same figures from the records alone.</summary>
    private static readonly string LiveSql = Totals("NULL::timestamptz", string.Empty);

    private static string Totals(string since, string summaries) => $$"""
        WITH run AS MATERIALIZED (SELECT {{since}} AS since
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
          ) x
          {{summaries}}
        )
        SELECT total.*,attention.* FROM (
          SELECT coalesce((SELECT json_agg(json_build_object('day',day,'payments',payments,'refunds',refunds,'expenses',expenses,'visits',visits) ORDER BY day)
              FROM (SELECT day,sum(payments) AS payments,sum(refunds) AS refunds,sum(expenses) AS expenses,sum(visits) AS visits
                FROM parts GROUP BY day) d),'[]')::text) total,
          ({{AttentionCounts}} FROM (SELECT $3::date AS today) day) attention
        """;

    public async Task<LiveInsights> LiveAsync(
        string branchId, string fromDay, string toDay, string timeZone, bool rollups, CancellationToken cancellationToken) =>
        (await sql.QuerySingleAsync(
            rollups ? RollupSql : LiveSql,
            [branchId, fromDay, toDay, timeZone],
            row => new LiveInsights(JsonSerializer.Deserialize<List<InsightsDay>>(row.GetString(0), Json)!, Attention(row, 1)),
            cancellationToken).ConfigureAwait(false))!;

    public async Task<AttentionList> AttentionAsync(string branchId, string today, CancellationToken cancellationToken) =>
        (await sql.QuerySingleAsync(
            AttentionSql,
            [branchId, today],
            row => Attention(row, 0),
            cancellationToken).ConfigureAwait(false))!;

    private static AttentionList Attention(DbDataReader row, int first) =>
        new(row.GetString(first), row.GetInt32(first + 1), row.GetInt32(first + 2), row.GetInt32(first + 3));
}
