using Forge.Application.Jobs;
using Microsoft.Extensions.Logging;

namespace Forge.Modules.Integrations.Application;

/// <summary>
/// Forge.Worker job <c>forge-payment-check</c> (every 5 minutes): asks Razorpay about payment links still open, for money
/// nobody was looking for: the webhook was never set up or did not arrive, and the payment screen is closed. Closed branches
/// too: a member may still pay what they owe. Branches are isolated.
/// </summary>
public sealed partial class OpenPaymentsTask(IOnlinePaymentStore store, OnlinePayments payments, BranchRuns runs, ILogger<OpenPaymentsTask> logger)
    : IRecurringTask
{
    public const string JobId = "forge-payment-check";

    public string Id => JobId;

    public string Cron => "*/5 * * * *";

    public string Queue => "integrations";

    public async Task<int> RunAsync(CancellationToken cancellationToken) =>
        await runs.RunAsync<OpenPaymentsTask, string>(
            await store.BranchesDueAsync(cancellationToken).ConfigureAwait(false), id => id, (task, branchId, ct) => task.CheckAsync(branchId, ct), cancellationToken)
            .ConfigureAwait(false);

    private async Task<int> CheckAsync(string branchId, CancellationToken cancellationToken)
    {
        try
        {
            return await payments.CheckOpenAsync(branchId, cancellationToken).ConfigureAwait(false);
        }
#pragma warning disable CA1031 // One branch's provider never stops the others.
        catch (Exception ex) when (ex is not OperationCanceledException)
#pragma warning restore CA1031
        {
            LogCheckFailed(ex, branchId);
            return 0;
        }
    }

    [LoggerMessage(Level = LogLevel.Error, Message = "Checking online payments failed for branch {BranchId}")]
    private partial void LogCheckFailed(Exception exception, string branchId);
}
