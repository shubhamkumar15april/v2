using Forge.Application.Abstractions;
using Forge.Application.Jobs;
using Forge.SharedKernel.Problems;
using Microsoft.Extensions.Logging;

namespace Forge.Modules.Integrations.Application;

/// <summary>
/// Forge.Worker job <c>forge-reminder-dispatch</c> (every 5 minutes): the same dispatch the desk runs by hand, for
/// every branch that has an enabled messaging gateway and due reminders. Branches are isolated: one branch's
/// failure (unsafe target, bad secret) is logged and the others still send. Audited as the system actor.
/// </summary>
public sealed class ReminderDispatchTask(IIntegrationStore store, ReminderDispatcher dispatcher, BranchRuns runs, ILogger<ReminderDispatchTask> logger)
    : IRecurringTask
{
    public const string JobId = "forge-reminder-dispatch";

    /// <summary>Reminders queued longer ago wait for a person: switching a gateway on must not send weeks of old ones.</summary>
    public const int MaxAgeHours = 24;

    public string Id => JobId;

    public string Cron => "*/5 * * * *";

    public string Queue => "integrations";

    public async Task<int> RunAsync(CancellationToken cancellationToken) =>
        await runs.RunAsync<ReminderDispatchTask, DueBranch>(
            await store.BranchesWithDueRemindersAsync(MaxAgeHours, cancellationToken).ConfigureAwait(false),
            due => due.BranchId,
            (task, due, ct) => task.SendAsync(due.BranchId, due.AccountsOnly, ct),
            cancellationToken).ConfigureAwait(false);

    private async Task<int> SendAsync(string branchId, bool accountsOnly, CancellationToken cancellationToken)
    {
        try
        {
            var result = await dispatcher.DispatchAsync(branchId, branchId, AuditActor.System(branchId), cancellationToken, MaxAgeHours, accountsOnly).ConfigureAwait(false);
            return result?.Processed ?? 0;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            logger.LogError(ex, "Reminder dispatch failed for branch {BranchId}", branchId);
            var reason = ex is ForgeProblemException ? ex.Message : "Sending messages failed.";
            await store.ProviderFailedAsync(branchId, "messaging", reason.Length > 200 ? reason[..200] : reason, cancellationToken).ConfigureAwait(false);
            return 0;
        }
    }
}
