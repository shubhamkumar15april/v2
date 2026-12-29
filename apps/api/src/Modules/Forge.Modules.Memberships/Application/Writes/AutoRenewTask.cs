using Forge.Application.Abstractions;
using Forge.Application.Jobs;
using Microsoft.Extensions.Logging;

namespace Forge.Modules.Memberships.Application.Writes;

/// <summary>
/// Forge.Worker job <c>forge-auto-renew</c> (hourly): renews the memberships set to renew by themselves in every open branch
/// (WF-18, scheduled-jobs.ts in the BFF). It raises the next invoice; nothing is charged. Branches are isolated: a failure
/// is logged and the others still run.
/// </summary>
public sealed class AutoRenewTask(
    IAutoRenewStore store, AutoRenewals renewals, IBranchDirectory branches, ISystemSession session, BranchRuns runs, ILogger<AutoRenewTask> logger)
    : IRecurringTask
{
    public const string JobId = "forge-auto-renew";

    public string Id => JobId;

    public string Cron => "0 * * * *";

    public string Queue => "default";

    public async Task<int> RunAsync(CancellationToken cancellationToken) =>
        await runs.RunAsync<AutoRenewTask, string>(
            await store.BranchesDueAsync(cancellationToken).ConfigureAwait(false), id => id, (task, branchId, ct) => task.RenewAsync(branchId, ct), cancellationToken)
            .ConfigureAwait(false);

    private async Task<int> RenewAsync(string branchId, CancellationToken cancellationToken)
    {
        using var _ = session.ActAs("auto-renew", branchId);
        try
        {
            var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
            return (await renewals.RenewDueAsync(branch, cancellationToken).ConfigureAwait(false)).Renewed.Count;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            logger.LogError(ex, "Automatic renewals failed for branch {BranchId}", branchId);
            return 0;
        }
    }
}
