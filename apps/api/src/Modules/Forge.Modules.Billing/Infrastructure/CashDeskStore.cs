using System.Data.Common;
using Forge.Application.Abstractions;
using Forge.Modules.Billing.Application.CashDesk;
using NodaTime;

namespace Forge.Modules.Billing.Infrastructure;

/// <summary>SQL from backoffice.ts (cash desk).</summary>
internal sealed class CashDeskStore(ISqlExecutor sql) : ICashDeskStore
{
    private const string Columns = """
        id,status,currency,opening_float_minor,opened_by,opened_at,cash_in_minor,cash_out_minor,expected_minor,counted_minor,
        variance_minor,close_note,closed_by,closed_at
        """;

    private const string MovementsSql = """
        SELECT
          (SELECT coalesce(sum(p.amount_minor),0) FROM forge.payments p
            WHERE p.branch_id=$1 AND p.method='cash' AND p.received_at>=$2 AND p.received_at<$3)::bigint,
          (SELECT coalesce(sum(r.amount_minor),0) FROM forge.refunds r JOIN forge.payments p ON p.id=r.payment_id
            WHERE r.branch_id=$1 AND p.method='cash' AND r.created_at>=$2 AND r.created_at<$3)::bigint
        """;

    private const string InsertSql = """
        INSERT INTO forge.cash_sessions (id,branch_id,status,currency,opening_float_minor,opened_by,opened_at)
        VALUES ($1,$2,'open',$3,$4,$5,$6)
        """;

    private const string CloseSql = """
        UPDATE forge.cash_sessions SET status='closed',cash_in_minor=$2,cash_out_minor=$3,expected_minor=$4,
          counted_minor=$5,variance_minor=$6,close_note=$7,closed_by=$8,closed_at=$9 WHERE id=$1
        """;

    public Task<IReadOnlyList<CashSessionRow>> RecentAsync(string branchId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            $"SELECT {Columns} FROM forge.cash_sessions WHERE branch_id=$1 ORDER BY opened_at DESC,id LIMIT 15", [branchId], Read, cancellationToken);

    public Task<CashSessionRow?> LockOpenAsync(string branchId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            $"SELECT {Columns} FROM forge.cash_sessions WHERE branch_id=$1 AND status='open' FOR UPDATE",
            [branchId],
            row => (CashSessionRow?)Read(row),
            cancellationToken);

    public async Task<CashMovements> MovementsAsync(string branchId, Instant from, Instant until, CancellationToken cancellationToken) =>
        (await sql.QuerySingleAsync(
            MovementsSql, [branchId, from, until], row => new CashMovements(row.GetInt64(0), row.GetInt64(1)), cancellationToken).ConfigureAwait(false))!;

    public Task InsertAsync(
        string sessionId, string branchId, string currency, long openingFloatMinor, string openedBy, Instant openedAt, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(InsertSql, [sessionId, branchId, currency, openingFloatMinor, openedBy, openedAt], cancellationToken);

    public Task CloseAsync(CashClosing closing, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(closing);
        return sql.ExecuteAsync(
            CloseSql,
            [closing.SessionId, closing.Movements.CashIn, closing.Movements.CashOut, closing.ExpectedMinor, closing.CountedMinor, closing.VarianceMinor,
                closing.Note, closing.ClosedBy, closing.ClosedAt],
            cancellationToken);
    }

    private static CashSessionRow Read(DbDataReader row) => new(
        row.GetString(0), row.GetString(1), row.GetString(2), row.GetInt64(3), row.GetString(4), row.GetFieldValue<Instant>(5), Number(row, 6), Number(row, 7),
        Number(row, 8), Number(row, 9), Number(row, 10), Text(row, 11), Text(row, 12), row.IsDBNull(13) ? null : row.GetFieldValue<Instant>(13));

    private static long? Number(DbDataReader row, int ordinal) => row.IsDBNull(ordinal) ? null : row.GetInt64(ordinal);

    private static string? Text(DbDataReader row, int ordinal) => row.IsDBNull(ordinal) ? null : row.GetString(ordinal);
}
