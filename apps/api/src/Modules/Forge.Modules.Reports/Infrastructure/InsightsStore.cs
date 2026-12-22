using Forge.Application.Abstractions;
using Forge.Modules.Reports.Application.Insights;
using NodaTime;
using NodaTime.Text;

namespace Forge.Modules.Reports.Infrastructure;

/// <summary>SQL from reports.ts (insights). Day boundaries use the branch time zone.</summary>
internal sealed class InsightsStore(ISqlExecutor sql) : IInsightsStore
{
    private const string CashSql = """
        SELECT coalesce((SELECT sum(amount_minor) FROM forge.payments WHERE branch_id=$1
          AND received_at >= ($2::timestamp AT TIME ZONE $4) AND received_at < (($3::date+1)::timestamp AT TIME ZONE $4)),0)::float8 AS "grossPaymentsMinor",
          coalesce((SELECT sum(amount_minor) FROM forge.refunds WHERE branch_id=$1
          AND created_at >= ($2::timestamp AT TIME ZONE $4) AND created_at < (($3::date+1)::timestamp AT TIME ZONE $4)),0)::float8 AS "refundsMinor"
        """;

    private const string AttendanceSql = """
        SELECT gym_day AS day,count(*)::int AS count FROM forge.attendance WHERE branch_id=$1 AND gym_day BETWEEN $2 AND $3
        GROUP BY gym_day ORDER BY gym_day
        """;

    private const string ExpensesSql =
        "SELECT coalesce(sum(amount_minor),0)::float8 AS amount FROM forge.expenses WHERE branch_id=$1 AND expense_date BETWEEN $2 AND $3";

    private const string AttentionSql = """
        SELECT 'Rule-based operational attention checklist (no AI/ML predictions)' AS "ruleLabel",
          (SELECT count(*)::int FROM forge.maintenance_tasks WHERE branch_id=$1 AND status<>'done' AND due_on<$2) AS "overdueMaintenanceCount",
          (SELECT count(*)::int FROM forge.reconciliation_incidents WHERE branch_id=$1 AND status='open') AS "openReconciliationIncidentsCount",
          (SELECT count(*)::int FROM forge.leads WHERE branch_id=$1 AND follow_up_on<=$2 AND stage NOT IN ('won','lost')) AS "dueLeadFollowUpsCount"
        """;

    public async Task<CashTotals> CashAsync(string branchId, string fromDay, string toDay, string timeZone, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
            CashSql, [branchId, fromDay, toDay, timeZone], row => new CashTotals((long)row.GetDouble(0), (long)row.GetDouble(1)), cancellationToken)
            .ConfigureAwait(false) ?? new CashTotals(0, 0);

    public Task<IReadOnlyList<AttendancePoint>> AttendanceAsync(string branchId, string fromDay, string toDay, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            AttendanceSql,
            [branchId, fromDay, toDay],
            row => new AttendancePoint(LocalDatePattern.Iso.Format(row.GetFieldValue<LocalDate>(0)), row.GetInt32(1)),
            cancellationToken);

    public async Task<long> ExpensesAsync(string branchId, string fromDay, string toDay, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(ExpensesSql, [branchId, fromDay, toDay], row => (long)row.GetDouble(0), cancellationToken).ConfigureAwait(false);

    public async Task<AttentionList> AttentionAsync(string branchId, string today, CancellationToken cancellationToken) =>
        (await sql.QuerySingleAsync(
            AttentionSql,
            [branchId, today],
            row => new AttentionList(row.GetString(0), row.GetInt32(1), row.GetInt32(2), row.GetInt32(3)),
            cancellationToken).ConfigureAwait(false))!;
}
