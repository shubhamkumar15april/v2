using System.Globalization;
using Forge.Application.Abstractions;
using Forge.Modules.Billing.Application.Reconciliation;
using NodaTime;
using NodaTime.Text;

namespace Forge.Modules.Billing.Infrastructure;

/// <summary>The reconciliation statement of the former <c>forge.reconcile_ledgers</c>, run as plain SQL.</summary>
internal sealed class LedgerReconciliationStore(ISqlExecutor sql) : ILedgerReconciliationStore
{
    private const string ReconcileSql = """
        WITH invoice_allocations AS (
          SELECT invoice_id,sum(amount_minor) AS net FROM forge.payment_allocations
          WHERE branch_id=$1 GROUP BY invoice_id
        ), payment_allocations AS (
          SELECT payment_id,sum(amount_minor) AS net FROM forge.payment_allocations
          WHERE branch_id=$1 GROUP BY payment_id
        ), refund_totals AS (
          SELECT payment_id,sum(amount_minor) AS total FROM forge.refunds WHERE branch_id=$1 GROUP BY payment_id
        ), mismatches AS (
          SELECT 'invoice_allocation_mismatch' AS category,'invoice' AS entity_type,i.id AS entity_id,
            jsonb_build_object('status',i.status,'totalMinor',i.total_minor,'netAllocatedMinor',coalesce(a.net,0)) AS details
          FROM forge.invoices i LEFT JOIN invoice_allocations a ON a.invoice_id=i.id
          WHERE i.branch_id=$1 AND (a.net<0 OR a.net>i.total_minor OR (i.status='void' AND a.net<>0))
          UNION ALL
          SELECT 'payment_ledger_mismatch','payment',p.id,
            jsonb_build_object('amountMinor',p.amount_minor,'netAllocatedMinor',coalesce(a.net,0),'refundedMinor',coalesce(r.total,0),
              'unallocatedMinor',p.amount_minor-coalesce(a.net,0)-coalesce(r.total,0))
          FROM forge.payments p LEFT JOIN payment_allocations a ON a.payment_id=p.id LEFT JOIN refund_totals r ON r.payment_id=p.id
          WHERE p.branch_id=$1 AND (a.net<0 OR r.total<0 OR p.amount_minor-coalesce(a.net,0)-coalesce(r.total,0)<0)
          UNION ALL
          SELECT 'negative_inventory','inventory_item',item_id,jsonb_build_object('onHand',sum(delta))
          FROM forge.inventory_movements WHERE branch_id=$1 GROUP BY item_id HAVING sum(delta)<0
        ), opened AS (
          INSERT INTO forge.reconciliation_incidents (id,branch_id,detected_at,category,entity_type,entity_id,details,status)
          SELECT 'rec_'||replace(gen_random_uuid()::text,'-',''),$1,$2,category,entity_type,entity_id,details,'open'
          FROM mismatches ON CONFLICT (branch_id,category,entity_type,entity_id) WHERE status='open' DO NOTHING
          RETURNING category,entity_type,entity_id
        )
        INSERT INTO forge.audit_events (id,occurred_at,actor_role,action,entity_type,entity_id,branch_id,metadata,request_id)
        SELECT 'aud_'||replace(gen_random_uuid()::text,'-',''),$2,'system','reconciliation.incident_detected',
          entity_type,entity_id,$1,jsonb_build_object('category',category),'reconciliation-job' FROM opened
        """;

    private const string WritesSinceSql = """
        SELECT EXISTS (SELECT 1 FROM forge.invoices WHERE branch_id = $1 AND created_at >= $2)
          OR EXISTS (SELECT 1 FROM forge.payments WHERE branch_id = $1 AND created_at >= $2)
          OR EXISTS (SELECT 1 FROM forge.refunds WHERE branch_id = $1 AND created_at >= $2)
          OR EXISTS (SELECT 1 FROM forge.payment_allocations WHERE branch_id = $1 AND created_at >= $2)
          OR EXISTS (SELECT 1 FROM forge.inventory_movements WHERE branch_id = $1 AND created_at >= $2)
        """;

    private const string SaveCheckpointSql = """
        INSERT INTO forge.job_checkpoints (id, branch_id, job_type, effective_through_gym_day, updated_at, last_successful_run_id)
        VALUES ('jc_' || replace(gen_random_uuid()::text, '-', ''), $1, 'ledger_reconciliation', $2::date, $3, $4)
        ON CONFLICT (branch_id, job_type) DO UPDATE SET
          effective_through_gym_day = excluded.effective_through_gym_day,
          updated_at = excluded.updated_at,
          last_successful_run_id = excluded.last_successful_run_id
        """;

    private const string RecordFailureSql = """
        INSERT INTO forge.job_runs (id, branch_id, job_type, started_at, completed_at, effective_from_gym_day,
          effective_through_gym_day, status, processed_count, failed_count, safe_error_summary)
        VALUES ('jr_' || replace(gen_random_uuid()::text, '-', ''), $1, 'ledger_reconciliation', $2, $3, $4::date, $4::date, 'failed', 0, 1, $5)
        """;

    private static readonly InstantPattern RunIdPattern = InstantPattern.CreateWithInvariantCulture("uuuuMMddHHmmss");

    public async Task<IReadOnlyList<string>> ListBranchesAsync(CancellationToken cancellationToken) =>
        await sql.QueryAsync("SELECT id FROM forge.branches ORDER BY id", [], row => row.GetString(0), cancellationToken).ConfigureAwait(false);

    public async Task<int> ReconcileAsync(string branchId, Instant now, CancellationToken cancellationToken)
    {
        await sql.ExecuteAsync("SELECT pg_advisory_xact_lock(hashtextextended('reconciliation:'||$1::text,0))", [branchId], cancellationToken).ConfigureAwait(false);
        return await sql.ExecuteAsync(ReconcileSql, [branchId, now], cancellationToken).ConfigureAwait(false);
    }

    public async Task<Instant?> LastReconciledAsync(string branchId, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync<Instant?>(
            "SELECT updated_at FROM forge.job_checkpoints WHERE branch_id = $1 AND job_type = 'ledger_reconciliation'",
            [branchId],
            row => row.GetFieldValue<Instant>(0),
            cancellationToken).ConfigureAwait(false);

    public async Task<bool> HasLedgerWritesSinceAsync(string branchId, Instant since, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(WritesSinceSql, [branchId, since], row => row.GetBoolean(0), cancellationToken).ConfigureAwait(false);

    /// <summary><c>current_date</c> and <c>'reconcile_'||to_char(now(),'YYYYMMDDHH24MISS')</c>, taken from the clock in UTC.</summary>
    public Task SaveCheckpointAsync(string branchId, Instant now, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            SaveCheckpointSql,
            [branchId, now.InUtc().Date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), now, $"reconcile_{RunIdPattern.Format(now)}"],
            cancellationToken);

    public Task RecordFailureAsync(string branchId, Instant startedAt, Instant completedAt, string sqlState, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            RecordFailureSql,
            [branchId, startedAt, completedAt, startedAt.InUtc().Date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), sqlState],
            cancellationToken);
}
