using Forge.Application.Abstractions;
using Forge.Application.Jobs;
using Microsoft.Extensions.Logging;

namespace Forge.Modules.Integrations.Application;

/// <summary>
/// Forge.Worker job <c>forge-reminder-dispatch</c> (every 5 minutes): the same dispatch the desk runs by hand, for
/// every branch that has an enabled messaging gateway and due reminders. Branches are isolated: one branch's
/// failure (unsafe target, bad secret) is logged and the others still send. Audited as the system actor.
/// </summary>
public sealed class ReminderDispatchTask(IIntegrationStore store, ReminderDispatcher dispatcher, ILogger<ReminderDispatchTask> logger)
    : IRecurringTask
{
    public const string JobId = "forge-reminder-dispatch";

    public string Id => JobId;

    public string Cron => "*/5 * * * *";

    public string Queue => "integrations";

    public async Task<int> RunAsync(CancellationToken cancellationToken)
    {
        var processed = 0;
        foreach (var branchId in await store.BranchesWithDueRemindersAsync(cancellationToken).ConfigureAwait(false))
        {
            try
            {
                var result = await dispatcher.DispatchAsync(branchId, branchId, AuditActor.System(branchId), cancellationToken).ConfigureAwait(false);
                processed += result?.Processed ?? 0;
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logger.LogError(ex, "Reminder dispatch failed for branch {BranchId}", branchId);
            }
        }

        return processed;
    }
}
