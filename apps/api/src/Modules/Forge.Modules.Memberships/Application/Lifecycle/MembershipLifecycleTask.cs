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
/// <c>job_runs</c> row. A member whose update fails is undone alone: the others are saved, the run is recorded as partial
/// and the checkpoint stays, so the next run tries again. A failing branch is recorded as failed; the others continue.
/// One transaction per branch (the SQL ran all branches in one transaction), so locks are held for less time.
/// </summary>
public sealed class MembershipLifecycleTask(IUnitOfWork unitOfWork, IMembershipLifecycleStore store, ReconcileMember reconcile, IClock clock) : IMaintenanceTask
{
    /// <summary>Failures named in <c>safe_error_summary</c>; <c>failed_count</c> holds them all.</summary>
    private const int NamedFailures = 5;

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
                        var errors = new List<string>();
                        foreach (var memberId in await store.MembersDueAsync(branch.Id, today, ct).ConfigureAwait(false))
                        {
                            try
                            {
                                // Inside this transaction, so a savepoint: only this member's changes are undone.
                                processed += await unitOfWork.InTransactionAsync(
                                    member => reconcile.ExecuteAsync(branch.Id, memberId, today, branch.TimeZone, member), ct).ConfigureAwait(false);
                            }
                            catch (Exception error) when (error is DbException or InvalidOperationException)
                            {
                                errors.Add($"{SqlState(error)} {memberId}");
                            }
                        }

                        var completedAt = clock.GetCurrentInstant();
                        if (errors.Count == 0)
                        {
                            await store.SaveCheckpointAsync(branch.Id, today, runId, completedAt, ct).ConfigureAwait(false);
                        }

                        await store.RecordRunAsync(
                            new LifecycleRun(
                                runId, branch.Id, startedAt, completedAt, from, today, errors.Count == 0 ? "completed" : "partial", processed, errors.Count,
                                errors.Count == 0 ? null : string.Join(", ", errors.Take(NamedFailures))),
                            ct).ConfigureAwait(false);
                        return processed;
                    },
                    cancellationToken).ConfigureAwait(false);
            }
            catch (Exception error) when (error is DbException or InvalidOperationException)
            {
                await unitOfWork.InTransactionAsync(
                    async ct =>
                    {
                        await store.RecordRunAsync(new LifecycleRun(runId, branch.Id, startedAt, clock.GetCurrentInstant(), from, today, "failed", 0, 1, SqlState(error)), ct).ConfigureAwait(false);
                        return 0;
                    },
                    cancellationToken).ConfigureAwait(false);
            }
        }

        return total;
    }

    private static string SqlState(Exception error) => (error as DbException)?.SqlState ?? "XX000";
}
