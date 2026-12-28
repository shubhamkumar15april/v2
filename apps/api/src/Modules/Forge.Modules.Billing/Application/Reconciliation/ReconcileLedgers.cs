using System.Data.Common;
using Forge.Application.Abstractions;
using Forge.Application.Jobs;
using NodaTime;

namespace Forge.Modules.Billing.Application.Reconciliation;

public interface ILedgerReconciliationStore
{
    Task<IReadOnlyList<string>> ListBranchesAsync(CancellationToken cancellationToken);

    /// <summary>Takes the branch reconciliation lock and opens incidents for new mismatches; returns how many were opened.</summary>
    Task<int> ReconcileAsync(string branchId, Instant now, CancellationToken cancellationToken);

    Task<Instant?> LastReconciledAsync(string branchId, CancellationToken cancellationToken);

    /// <summary>True when any invoice, payment, refund, allocation or stock movement was created since <paramref name="since"/>.</summary>
    Task<bool> HasLedgerWritesSinceAsync(string branchId, Instant since, CancellationToken cancellationToken);

    Task SaveCheckpointAsync(string branchId, Instant now, CancellationToken cancellationToken);

    /// <summary>Leaves a failed <c>job_runs</c> row, so the owner's alerts and the operator's log show it.</summary>
    Task RecordFailureAsync(string branchId, Instant startedAt, Instant completedAt, string sqlState, CancellationToken cancellationToken);
}

/// <summary>
/// <c>forge.reconcile_ledgers(branch)</c>: invoice over/under-allocation, payment ledger imbalance and negative stock
/// become open <c>reconciliation_incidents</c> (once each), each with a <c>reconciliation.incident_detected</c> audit row.
/// </summary>
public sealed class ReconcileLedgers(IUnitOfWork unitOfWork, ILedgerReconciliationStore store, IClock clock)
{
    public Task<int> ExecuteAsync(string branchId, CancellationToken cancellationToken) =>
        unitOfWork.InTransactionAsync(ct => store.ReconcileAsync(branchId, clock.GetCurrentInstant(), ct), cancellationToken);
}

/// <summary>
/// The reconciliation loop of <c>forge.run_maintenance()</c>: a branch is reconciled when it never was, when the last run
/// is 24 hours old, or when ledger rows were written since (15 minutes back when there is no checkpoint); then its
/// checkpoint moves. A failing branch is recorded in <c>job_runs</c> and the others continue.
/// </summary>
public sealed class LedgerReconciliationTask(IUnitOfWork unitOfWork, ILedgerReconciliationStore store, IClock clock) : IMaintenanceTask
{
    public int Order => 20;

    public string Name => "ledger_reconciliation";

    public async Task<int> RunAsync(CancellationToken cancellationToken)
    {
        var opened = 0;
        foreach (var branchId in await store.ListBranchesAsync(cancellationToken).ConfigureAwait(false))
        {
            var startedAt = clock.GetCurrentInstant();
            try
            {
                opened += await unitOfWork.InTransactionAsync(
                    async ct =>
                    {
                        var now = clock.GetCurrentInstant();
                        var last = await store.LastReconciledAsync(branchId, ct).ConfigureAwait(false);
                        var dirty = last is null
                            || last <= now - Duration.FromHours(24)
                            || await store.HasLedgerWritesSinceAsync(branchId, last ?? now - Duration.FromMinutes(15), ct).ConfigureAwait(false);
                        if (!dirty)
                        {
                            return 0;
                        }

                        var count = await store.ReconcileAsync(branchId, now, ct).ConfigureAwait(false);
                        await store.SaveCheckpointAsync(branchId, now, ct).ConfigureAwait(false);
                        return count;
                    },
                    cancellationToken).ConfigureAwait(false);
            }
            catch (DbException error)
            {
                // Isolate per-branch reconciliation errors so other branches and the clean-up still run, but leave a record.
                await store.RecordFailureAsync(branchId, startedAt, clock.GetCurrentInstant(), error.SqlState ?? "XX000", cancellationToken).ConfigureAwait(false);
            }
        }

        return opened;
    }
}
