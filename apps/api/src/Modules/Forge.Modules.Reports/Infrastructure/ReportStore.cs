using System.Data.Common;
using System.Text.Json;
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
        if (!query.Csv && CountSql(query) is not null)
        {
            statement += FormattableString.Invariant($"\nLIMIT {ExportReport.JsonRowLimit}");
        }

        return sql.StreamAsync(statement, args, Row, cancellationToken);
    }

    public async Task<int?> CountAsync(ReportQuery query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        return CountSql(query) is var (statement, args)
            ? await sql.QuerySingleAsync(statement, args, row => row.GetInt32(0), cancellationToken).ConfigureAwait(false)
            : null;
    }

    /// <summary>The reports that grow with the years and have no totals (reports.ts <c>count</c>).</summary>
    private static (string Sql, object?[] Args)? CountSql(ReportQuery q)
    {
        var b = q.Branch;
        return q.Name switch
        {
            "cash_summary" => (
                $"SELECT count(*)::int FROM forge.payments WHERE branch_id=$1 AND received_at {Between("received_at")}",
                [b.Id, q.From, q.To, b.TimeZone]),
            "membership_status" => ("SELECT count(*)::int FROM forge.members WHERE branch_id=$1 AND status<>'anonymized'", [b.Id]),
            "attendance" => ("SELECT count(*)::int FROM forge.attendance WHERE branch_id=$1 AND gym_day BETWEEN $2 AND $3", [b.Id, q.From, q.To]),
            "class_bookings" => (
                $"""
                SELECT count(*)::int FROM forge.bookings b JOIN forge.classes c ON c.id=b.class_id AND c.branch_id=b.branch_id
                WHERE b.branch_id=$1 AND c.starts_at {Between("c.starts_at")}
                """,
                [b.Id, q.From, q.To, b.TimeZone]),
            _ => null,
        };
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
                WHERE i.branch_id=$1 AND i.status IN ('open','partially_paid') AND i.total_minor>a.net ORDER BY i.due_date,i.id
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
            "monthly_accounts" => (MonthlyAccounts(q), q.Rollup is { } rollup
                ? [q.From, q.To, JsonSerializer.Serialize(rollup.Facts, JsonSerializerOptions.Web)]
                : [q.From, q.To, b.Id, b.TimeZone]),
            "day_book" => (DayBook(q), [.. period, b.TimeZone]),
            _ => throw new ArgumentOutOfRangeException(nameof(q), q.Name, "Unknown report."),
        };
    }

    /// <summary>A minor-unit expression: major units with the currency's decimals for CSV, whole minor units for JSON.</summary>
    private static string Money(ReportQuery q, string expression)
    {
        if (!q.Csv)
        {
            return $"({expression})::bigint";
        }

        var digits = Forge.SharedKernel.Common.Money.MinorUnitDigits(q.Branch.Currency);
        var divisor = (int)Math.Pow(10, digits);
        return FormattableString.Invariant($"round(({expression})::numeric/{divisor},{digits})");
    }

    /// <summary>account-reports.ts <c>monthlyAccounts()</c>: the rollups' facts when the query has them, else the ledgers.</summary>
    private static string MonthlyAccounts(ReportQuery q)
    {
        static string InWindow(string column) =>
            $"{column} >= ($1::date::timestamp AT TIME ZONE $4) AND {column} < (($2::date+1)::timestamp AT TIME ZONE $4)";
        static string Method(string method) => $"coalesce(sum(amount) FILTER (WHERE kind='payment' AND method='{method}'),0)";
        var facts = q.Rollup is not null
            ? "SELECT month,kind,method,amount FROM jsonb_to_recordset($3::jsonb) AS f(month text,kind text,method text,amount numeric)"
            : $"""
              SELECT to_char(received_at AT TIME ZONE $4,'YYYY-MM') AS month,'payment' AS kind,method::text AS method,sum(amount_minor) AS amount
                FROM forge.payments WHERE branch_id=$3 AND {InWindow("received_at")} GROUP BY 1,3
              UNION ALL SELECT to_char(created_at AT TIME ZONE $4,'YYYY-MM'),'refund',NULL,sum(amount_minor)
                FROM forge.refunds WHERE branch_id=$3 AND {InWindow("created_at")} GROUP BY 1
              UNION ALL SELECT to_char(expense_date,'YYYY-MM'),'expense',NULL,sum(amount_minor)
                FROM forge.expenses WHERE branch_id=$3 AND expense_date BETWEEN $1::date AND $2::date GROUP BY 1
              """;
        return $"""
            WITH facts AS ({facts}),
            months AS (SELECT to_char(m,'YYYY-MM') AS month
              FROM generate_series(date_trunc('month',$1::date::timestamp),$2::date::timestamp,interval '1 month') m),
            totals AS (SELECT month,{Method("cash")} AS cash,{Method("upi_manual")} AS upi,{Method("card_manual")} AS card,
              {Method("bank_transfer")} AS bank,{Method("razorpay")} AS online,
              coalesce(sum(amount) FILTER (WHERE kind='payment'),0) AS received,
              coalesce(sum(amount) FILTER (WHERE kind='refund'),0) AS refunds,
              coalesce(sum(amount) FILTER (WHERE kind='expense'),0) AS expenses
              FROM months LEFT JOIN facts USING (month) GROUP BY month)
            SELECT month,{Money(q, "cash")},{Money(q, "upi")},{Money(q, "card")},{Money(q, "bank")},{Money(q, "online")},
              {Money(q, "received-cash-upi-card-bank-online")},{Money(q, "received")},{Money(q, "refunds")},{Money(q, "expenses")},
              {Money(q, "received-refunds-expenses")}
            FROM totals ORDER BY month
            """;
    }

    /// <summary>account-reports.ts <c>dayBook()</c>: one row per payment, refund and expense.</summary>
    private static string DayBook(ReportQuery q)
    {
        const string methodName =
            """
            CASE p.method WHEN 'cash' THEN 'Cash' WHEN 'upi_manual' THEN 'UPI' WHEN 'card_manual' THEN 'Card'
              WHEN 'bank_transfer' THEN 'Bank transfer' WHEN 'razorpay' THEN 'Online (Razorpay)' ELSE 'Other' END
            """;
        const string invoiceNumbers =
            """
            (SELECT string_agg(DISTINCT i.number,' ' ORDER BY i.number) FROM forge.payment_allocations a
              JOIN forge.invoices i ON i.id=a.invoice_id WHERE a.payment_id=p.id)
            """;
        var none = Money(q, "NULL::bigint");
        return $"""
            SELECT to_char(p.received_at AT TIME ZONE $4,'YYYY-MM-DD'),'Payment',{methodName},{invoiceNumbers},
              p.external_reference::text,m.member_code::text,NULL::text,{Money(q, "p.amount_minor")},{none},p.id
              FROM forge.payments p LEFT JOIN forge.members m ON m.id=p.member_id AND m.branch_id=p.branch_id
              WHERE p.branch_id=$1 AND p.received_at {Between("p.received_at")}
            UNION ALL SELECT to_char(r.created_at AT TIME ZONE $4,'YYYY-MM-DD'),'Refund',{methodName},{invoiceNumbers},
              p.external_reference,m.member_code,r.reason,{none},{Money(q, "r.amount_minor")},r.id
              FROM forge.refunds r JOIN forge.payments p ON p.id=r.payment_id AND p.branch_id=r.branch_id
              LEFT JOIN forge.members m ON m.id=p.member_id AND m.branch_id=p.branch_id
              WHERE r.branch_id=$1 AND r.created_at {Between("r.created_at")}
            UNION ALL SELECT e.expense_date::text,CASE WHEN e.reverses_expense_id IS NULL THEN 'Expense' ELSE 'Expense reversal' END,
              e.category,NULL,e.reference,e.supplier,e.reversal_reason,{none},{Money(q, "e.amount_minor")},e.id
              FROM forge.expenses e WHERE e.branch_id=$1 AND e.expense_date BETWEEN $2 AND $3
            ORDER BY 1,2,10
            """;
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
                // Only CSV amounts in major units have decimals; sums of bigint come back as numeric without any.
                decimal value when value.Scale > 0 => value,
                decimal value => (long)value,
                double value => (long)value,
                var value => value,
            };
        }

        return values;
    }
}
