using System.Data.Common;
using Forge.Application.Abstractions;
using Forge.Application.Jobs;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identifiers;
using NodaTime;

namespace Forge.Modules.Memberships.Application.Lifecycle;

/// <summary>
/// <c>forge.run_membership_lifecycle()</c>: for each branch (skipping one another runner is processing), reconciles every
/// member with something due by the branch's local today, then moves the branch checkpoint and records a completed
/// <c>job_runs</c> row. A failing branch is rolled back and recorded as failed with its SQLSTATE; the others continue.
/// One transaction per branch (the SQL ran all branches in one transaction), so locks are held for less time.
/// </summary>
public sealed class MembershipLifecycleTask(IUnitOfWork unitOfWork, IMembershipLifecycleStore store, ReconcileMember reconcile, IClock clock) : IMaintenanceTask
{
    public int Order => 10;

    public string Name => "membership_lifecycle";

    public async Task<int> RunAsync(CancellationToken cancellationToken)
    {
        var total = 0;
        foreach (var branch in await store.ListBranchesAsync(cancellationToken).ConfigureAwait(false))
        {
            var runId = ForgeId.New("jr");
            var startedAt = clock.GetCurrentInstant();
            var today = GymCalendar.ParseDate(GymCalendar.GymDay(branch.TimeZone, startedAt));
            var from = today;
            try
            {
                total += await unitOfWork.InTransactionAsync(
                    async ct =>
                    {
                        if (!await store.TryLockBranchAsync(branch.Id, ct).ConfigureAwait(false))
                        {
                            return 0;
                        }

                        from = (await store.CheckpointAsync(branch.Id, ct).ConfigureAwait(false))?.PlusDays(1) ?? today;
                        if (from > today)
                        {
                            return 0;
                        }

                        var processed = 0;
                        foreach (var memberId in await store.MembersDueAsync(branch.Id, today, ct).ConfigureAwait(false))
                        {
                            processed += await reconcile.ExecuteAsync(branch.Id, memberId, today, branch.TimeZone, ct).ConfigureAwait(false);
                        }

                        var completedAt = clock.GetCurrentInstant();
                        await store.SaveCheckpointAsync(branch.Id, today, runId, completedAt, ct).ConfigureAwait(false);
                        await store.RecordRunAsync(new LifecycleRun(runId, branch.Id, startedAt, completedAt, from, today, true, processed, null), ct).ConfigureAwait(false);
                        return processed;
                    },
                    cancellationToken).ConfigureAwait(false);
            }
            catch (Exception error) when (error is DbException or InvalidOperationException)
            {
                var sqlState = (error as DbException)?.SqlState ?? "XX000";
                await unitOfWork.InTransactionAsync(
                    async ct =>
                    {
                        await store.RecordRunAsync(new LifecycleRun(runId, branch.Id, startedAt, clock.GetCurrentInstant(), from, today, false, 0, sqlState), ct).ConfigureAwait(false);
                        return 0;
                    },
                    cancellationToken).ConfigureAwait(false);
            }
        }

        return total;
    }
}
