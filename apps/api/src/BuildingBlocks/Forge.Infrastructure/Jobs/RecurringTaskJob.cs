using System.Diagnostics;
using Forge.Application.Jobs;
using Forge.Infrastructure.Observability;
using Forge.Infrastructure.Persistence;
using Hangfire;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Forge.Infrastructure.Jobs;

/// <summary>
/// Hangfire entry point for every module <see cref="IRecurringTask"/>: resolves the task by id in a fresh scope and
/// runs it under a session advisory lock (<c>forge-job:&lt;id&gt;</c>), recording the outcome in the job metrics.
/// A failed run is not retried by Hangfire: the next scheduled run picks the work up again.
/// </summary>
public sealed class RecurringTaskJob(ForgeDataSources dataSources, IServiceScopeFactory scopes, ILogger<RecurringTaskJob> logger)
{
    public static string LockKey(string taskId) => $"forge-job:{taskId}";

    [AutomaticRetry(Attempts = 0, OnAttemptsExceeded = AttemptsExceededAction.Fail)]
    public async Task RunAsync(string taskId, CancellationToken cancellationToken)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(taskId);
        var stopwatch = Stopwatch.StartNew();
        await using var connection = await dataSources.Jobs.OpenConnectionAsync(cancellationToken).ConfigureAwait(false);
        await using (var lockCommand = connection.CreateCommand())
        {
            lockCommand.CommandText = "SELECT pg_try_advisory_lock(hashtext(@key))";
            lockCommand.Parameters.AddWithValue("key", LockKey(taskId));
            if (await lockCommand.ExecuteScalarAsync(cancellationToken).ConfigureAwait(false) is not true)
            {
                logger.LogWarning("Skipping {JobId}: another runner holds its lock", taskId);
                ForgeTelemetry.RecordJob(taskId, "skipped", stopwatch.Elapsed, DateTimeOffset.UtcNow);
                return;
            }
        }

        var succeeded = false;
        try
        {
            await using var scope = scopes.CreateAsyncScope();
            var task = scope.ServiceProvider.GetServices<IRecurringTask>().SingleOrDefault(t => t.Id == taskId)
                ?? throw new InvalidOperationException($"No recurring task is registered with id '{taskId}'.");
            var processed = await task.RunAsync(cancellationToken).ConfigureAwait(false);
            logger.LogInformation("{JobId} processed {Count} records in {ElapsedMs} ms", taskId, processed, stopwatch.ElapsedMilliseconds);
            succeeded = true;
        }
        finally
        {
            ForgeTelemetry.RecordJob(taskId, succeeded ? "success" : "failed", stopwatch.Elapsed, DateTimeOffset.UtcNow);
            await using var unlock = connection.CreateCommand();
            unlock.CommandText = "SELECT pg_advisory_unlock(hashtext(@key))";
            unlock.Parameters.AddWithValue("key", LockKey(taskId));
            await unlock.ExecuteScalarAsync(CancellationToken.None).ConfigureAwait(false);
        }
    }
}
