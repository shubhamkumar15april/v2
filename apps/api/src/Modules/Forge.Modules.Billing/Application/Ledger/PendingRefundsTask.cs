using Forge.Application.Jobs;
using Microsoft.Extensions.Logging;

namespace Forge.Modules.Billing.Application.Ledger;

/// <summary>
/// Forge.Worker job <c>forge-refund-check</c> (every 5 minutes): asks Razorpay about refunds still on their way, for when a
/// webhook or an answer was lost. Closed branches too: money they owe still goes back. Branches are isolated.
/// </summary>
public sealed partial class PendingRefundsTask(IRefundRequestStore store, ProviderRefunds refunds, BranchRuns runs, ILogger<PendingRefundsTask> logger)
    : IRecurringTask
{
    public const string JobId = "forge-refund-check";

    public string Id => JobId;

    public string Cron => "*/5 * * * *";

    public string Queue => "integrations";

    public async Task<int> RunAsync(CancellationToken cancellationToken) =>
        await runs.RunAsync<PendingRefundsTask, string>(
            await store.BranchesDueAsync(cancellationToken).ConfigureAwait(false), id => id, (task, branchId, ct) => task.CheckAsync(branchId, ct), cancellationToken)
            .ConfigureAwait(false);

    private async Task<int> CheckAsync(string branchId, CancellationToken cancellationToken)
    {
        try
        {
            return await refunds.CheckPendingAsync(branchId, cancellationToken).ConfigureAwait(false);
        }
#pragma warning disable CA1031 // One branch's provider never stops the others.
        catch (Exception ex) when (ex is not OperationCanceledException)
#pragma warning restore CA1031
        {
            LogCheckFailed(ex, branchId);
            return 0;
        }
    }

    [LoggerMessage(Level = LogLevel.Error, Message = "Checking refunds failed for branch {BranchId}")]
    private partial void LogCheckFailed(Exception exception, string branchId);
}
