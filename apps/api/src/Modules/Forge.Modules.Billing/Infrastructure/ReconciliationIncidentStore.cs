using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Billing.Application.Reconciliation;
using NodaTime;

namespace Forge.Modules.Billing.Infrastructure;

/// <summary>privacy.ts reconciliation-incident SQL, verbatim.</summary>
internal sealed class ReconciliationIncidentStore(ISqlExecutor sql) : IReconciliationIncidentStore
{
    private const string ListSql = """
        SELECT id,detected_at,category,entity_type,entity_id,details::text,status,resolution_note
        FROM forge.reconciliation_incidents WHERE branch_id=$1
          AND ($2::timestamptz IS NULL OR date_trunc('milliseconds',detected_at) < $2::timestamptz
            OR (date_trunc('milliseconds',detected_at) = $2::timestamptz AND id > $3::text))
        ORDER BY date_trunc('milliseconds',detected_at) DESC,id LIMIT $4
        """;

    private const string ResolveSql = """
        UPDATE forge.reconciliation_incidents SET status='resolved',resolved_by=$3,resolved_at=now(),resolution_note=$4
        WHERE id=$1 AND branch_id=$2 AND status='open' RETURNING id,status,resolution_note
        """;

    public async Task<IReadOnlyList<ReconciliationIncident>> ListAsync(
        string branchId, ReconciliationIncidentCursor? after, int take, CancellationToken cancellationToken) =>
        await sql.QueryAsync(
                ListSql,
                [branchId, after?.DetectedAt, after?.Id, take],
                row => new ReconciliationIncident(
                    row.GetString(0),
                    JsTimestamp.Format(row.GetFieldValue<Instant>(1)),
                    row.GetString(2),
                    row.GetString(3),
                    row.GetString(4),
                    row.GetString(5),
                    row.GetString(6),
                    row.IsDBNull(7) ? null : row.GetString(7)),
                cancellationToken)
            .ConfigureAwait(false);

    private const string ExistsSql = "SELECT 1 FROM forge.reconciliation_incidents WHERE id=$1 AND branch_id=$2";

    public async Task<bool> ExistsAsync(string id, string branchId, CancellationToken cancellationToken) =>
        (await sql.QueryAsync(ExistsSql, [id, branchId], row => row.GetInt32(0), cancellationToken).ConfigureAwait(false)).Count > 0;

    public async Task<ReconciliationIncidentResolved?> ResolveAsync(string id, string branchId, string userId, string note, CancellationToken cancellationToken)
    {
        var rows = await sql.QueryAsync(
                ResolveSql,
                [id, branchId, userId, note],
                row => new ReconciliationIncidentResolved(row.GetString(0), row.GetString(1), row.IsDBNull(2) ? null : row.GetString(2)),
                cancellationToken)
            .ConfigureAwait(false);
        return rows.Count == 0 ? null : rows[0];
    }
}
