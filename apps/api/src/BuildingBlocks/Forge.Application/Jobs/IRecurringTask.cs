namespace Forge.Application.Jobs;

/// <summary>
/// A background job a module contributes to Forge.Worker, scheduled on its own cron (unlike
/// <see cref="IMaintenanceTask"/>, which runs inside the 15-minute maintenance run). The worker runs each task under
/// a session advisory lock keyed by <see cref="Id"/>, so overlapping runs (two workers, a slow run) are skipped.
/// Tasks are off until <c>Forge:Jobs:Recurring:&lt;Id&gt;:Enabled</c> is true.
/// </summary>
public interface IRecurringTask
{
    /// <summary>Stable Hangfire recurring-job id, also the lock key and the metrics label.</summary>
    string Id { get; }

    /// <summary>Cron expression, evaluated in UTC.</summary>
    string Cron { get; }

    /// <summary>Hangfire queue: one of <c>critical</c>, <c>default</c>, <c>integrations</c>, <c>privacy</c>.</summary>
    string Queue { get; }

    /// <summary>Runs one pass; returns the number of records processed.</summary>
    Task<int> RunAsync(CancellationToken cancellationToken);
}
