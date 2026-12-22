using System.Data.Common;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Reports.Application.Exports;
using NodaTime;
using NodaTime.Text;

namespace Forge.Modules.Reports.Infrastructure;

/// <summary>
/// The row queries of reports.ts as plain SELECTs: filtering, joins and ordering only. Shaping (JSON, totals, row cap,
/// CSV neutralization) and membership access statuses are done in C# by <see cref="ExportReport"/>.
/// </summary>
internal sealed class ReportStore(ISqlExecutor sql) : IReportStore
{

    public IAsyncEnumerable<object?[]> RowsAsync(ReportQuery query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var (statement, args) = Query(query);
        return sql.StreamAsync(statement, args, Row, cancellationToken);
    }

    public async Task<(long GrossPaymentsMinor, long RefundsMinor)> CashTotalsAsync(
        string branchId, string fromDay, string toDay, string timeZone, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
            $"""
            SELECT coalesce((SELECT sum(amount_minor) FROM forge.payments WHERE branch_id=$1 AND received_at {Between("received_at")}),0)::bigint,
              coalesce((SELECT sum(amount_minor) FROM forge.refunds WHERE branch_id=$1 AND created_at {Between("created_at")}),0)::bigint
            """,
            [branchId, fromDay, toDay, timeZone],
            row => (row.GetInt64(0), row.GetInt64(1)),
            cancellationToken).ConfigureAwait(false);

    /// <summary>Lead activities logged inside the report window (audit F-16).</summary>
    public async Task<int> LeadActivitiesCountAsync(string branchId, string fromDay, string toDay, string timeZone, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
            $"SELECT count(*)::int FROM forge.lead_activities WHERE branch_id=$1 AND occurred_at {Between("occurred_at")}",
            [branchId, fromDay, toDay, timeZone],
            row => row.GetInt32(0),
            cancellationToken).ConfigureAwait(false);

    /// <summary>The branch-local day window [$2, $3] ($4 = time zone) for a timestamp column.</summary>
    private static string Between(string column) =>
        $">= ($2::timestamp AT TIME ZONE $4) AND {column} < (($3::date+1)::timestamp AT TIME ZONE $4)";

    private static (string Sql, object?[] Args) Query(ReportQuery q)
    {
        var b = q.Branch;
        object?[] period = [b.Id, q.From, q.To];
        return q.Name switch
        {
            "cash_summary" => (
                $"""
                SELECT 'payment' AS kind,id,amount_minor,currency,method,received_at FROM forge.payments
                WHERE branch_id=$1 AND received_at {Between("received_at")}
                {(q.Csv ? $"""
                    UNION ALL SELECT 'refund',id,-amount_minor,$5::text,reason,created_at FROM forge.refunds
                    WHERE branch_id=$1 AND created_at {Between("created_at")}
                    """ : string.Empty)}
                ORDER BY 1,6,2
                """,
                q.Csv ? [.. period, b.TimeZone, b.Currency] : [.. period, b.TimeZone]),
            "outstanding_balances" => (
                """
                SELECT i.id,i.number,i.member_id,i.due_date,i.total_minor,i.total_minor-a.net,i.currency FROM forge.invoices i
                CROSS JOIN LATERAL (SELECT coalesce(sum(amount_minor),0) AS net FROM forge.payment_allocations WHERE invoice_id=i.id) a
                WHERE i.branch_id=$1 AND i.status<>'void' AND i.total_minor>a.net ORDER BY i.due_date,i.id
                """,
                [b.Id]),
            // F-16: leads created inside the window, each counted at its current stage.
            "lead_funnel" => (
                $"SELECT stage,count(*)::int FROM forge.leads WHERE branch_id=$1 AND created_at {Between("created_at")} GROUP BY stage ORDER BY stage",
                [.. period, b.TimeZone]),
            "membership_status" => (
                """
                SELECT id,member_code,first_name||' '||last_name FROM forge.members
                WHERE branch_id=$1 AND status<>'anonymized' ORDER BY member_code,id
                """,
                [b.Id]),
            "renewals" => (
                """
                SELECT s.id,m.id,m.member_code,m.first_name||' '||m.last_name,s.end_date,s.status
                FROM forge.memberships s JOIN forge.members m ON m.id=s.member_id AND m.branch_id=s.branch_id
                WHERE s.branch_id=$1 AND m.status<>'anonymized' AND s.status IN ('active','expired')
                  AND s.cancel_effective_date IS NULL
                  AND s.end_date BETWEEN $2::date - coalesce((SELECT (value->>'renewalWindowDays')::int FROM forge.settings WHERE branch_id=$1 AND key='policies'),14) AND $2::date + coalesce((SELECT (value->>'renewalWindowDays')::int FROM forge.settings WHERE branch_id=$1 AND key='policies'),14)
                ORDER BY s.end_date,s.id
                """,
                [b.Id, q.Today]),
            "attendance" => (
                """
                SELECT a.id,m.member_code,m.first_name||' '||m.last_name,a.gym_day,a.source,a.checked_in_at
                FROM forge.attendance a JOIN forge.members m ON m.id=a.member_id AND m.branch_id=a.branch_id
                WHERE a.branch_id=$1 AND a.gym_day BETWEEN $2 AND $3 ORDER BY a.checked_in_at DESC,a.id
                """,
                period),
            "class_bookings" => (
                $"""
                SELECT b.id,c.name,c.starts_at,m.member_code,m.first_name||' '||m.last_name,b.status FROM forge.bookings b
                JOIN forge.classes c ON c.id=b.class_id AND c.branch_id=b.branch_id
                JOIN forge.members m ON m.id=b.member_id AND m.branch_id=b.branch_id
                WHERE b.branch_id=$1 AND c.starts_at {Between("c.starts_at")} ORDER BY c.starts_at,b.id
                """,
                [.. period, b.TimeZone]),
            "expenses" => (
                """
                SELECT id,category,amount_minor,currency,expense_date,supplier,reference,reverses_expense_id,reversal_reason
                FROM forge.expenses WHERE branch_id=$1 AND expense_date BETWEEN $2 AND $3 ORDER BY expense_date,id
                """,
                period),
            _ => throw new ArgumentOutOfRangeException(nameof(q), q.Name, "Unknown report."),
        };
    }

    /// <summary>One row as JSON-ready values: dates as YYYY-MM-DD, timestamps as millisecond ISO, integers as long.</summary>
    private static object?[] Row(DbDataReader reader)
    {
        var values = new object?[reader.FieldCount];
        for (var i = 0; i < values.Length; i++)
        {
            values[i] = reader.IsDBNull(i) ? null : reader.GetValue(i) switch
            {
                LocalDate date => LocalDatePattern.Iso.Format(date),
                Instant instant => JsTimestamp.Format(instant),
                DateTime time => JsTimestamp.Format(Instant.FromDateTimeUtc(DateTime.SpecifyKind(time, DateTimeKind.Utc))),
                short value => (int)value,
                int value => value,
                long value => value,
                decimal value => (long)value,
                double value => (long)value,
                var value => value,
            };
        }

        return values;
    }
}
