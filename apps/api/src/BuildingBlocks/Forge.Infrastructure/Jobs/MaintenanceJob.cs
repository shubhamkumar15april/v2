using System.Diagnostics;
using Forge.Application.Jobs;
using Forge.Infrastructure.Observability;
using Forge.Infrastructure.Persistence;
using Hangfire;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Forge.Infrastructure.Jobs;

/// <summary>
/// Replaces the pg_cron job <c>forge-maintenance</c> (<c>*/15 * * * *</c> → <c>SELECT forge.run_maintenance()</c>) with
/// C# (ADR 0004): every registered <see cref="IMaintenanceTask"/> in order (membership lifecycle, ledger
/// reconciliation, expiry clean-up). No database function is called. A session-level advisory lock makes
/// overlapping runs harmless; the lifecycle and reconciliation steps also take the same per-branch transaction locks
/// as the SQL functions, so a stray pg_cron run during cutover cannot double-process a branch.
/// </summary>
public sealed class MaintenanceJob(ForgeDataSources dataSources, IServiceScopeFactory scopes, ILogger<MaintenanceJob> logger)
{
    public const string RecurringJobId = "forge-maintenance";
    public const string Cron = "*/15 * * * *";

    /// <summary>Lock key shared by every maintenance runner.</summary>
    public const string LockKey = "forge-maintenance";

    [DisableConcurrentExecution(timeoutInSeconds: 600)]
    [AutomaticRetry(Attempts = 0, OnAttemptsExceeded = AttemptsExceededAction.Fail)]
    [Queue("critical")]
    public async Task RunAsync(CancellationToken cancellationToken)
    {
        var stopwatch = Stopwatch.StartNew();
        await using var connection = await dataSources.Jobs.OpenConnectionAsync(cancellationToken).ConfigureAwait(false);
        await using (var lockCommand = connection.CreateCommand())
        {
            lockCommand.CommandText = "SELECT pg_try_advisory_lock(hashtext(@key))";
            lockCommand.Parameters.AddWithValue("key", LockKey);
            if (await lockCommand.ExecuteScalarAsync(cancellationToken).ConfigureAwait(false) is not true)
            {
                logger.LogWarning("Skipping maintenance run: another runner holds the {LockKey} lock", LockKey);
                ForgeTelemetry.RecordJob(RecurringJobId, "skipped", stopwatch.Elapsed, DateTimeOffset.UtcNow);
                return;
            }
        }

        var succeeded = false;
        try
        {
            await using var scope = scopes.CreateAsyncScope();
            foreach (var task in scope.ServiceProvider.GetServices<IMaintenanceTask>().OrderBy(t => t.Order))
            {
                var step = Stopwatch.StartNew();
                var processed = await task.RunAsync(cancellationToken).ConfigureAwait(false);
                logger.LogInformation("Maintenance step {Step} processed {Count} records in {ElapsedMs} ms", task.Name, processed, step.ElapsedMilliseconds);
            }

            logger.LogInformation("Maintenance run completed in {ElapsedMs} ms", stopwatch.ElapsedMilliseconds);
            succeeded = true;
        }
        finally
        {
            ForgeTelemetry.RecordJob(RecurringJobId, succeeded ? "success" : "failed", stopwatch.Elapsed, DateTimeOffset.UtcNow);
            await using var unlock = connection.CreateCommand();
            unlock.CommandText = "SELECT pg_advisory_unlock(hashtext(@key))";
            unlock.Parameters.AddWithValue("key", LockKey);
            await unlock.ExecuteScalarAsync(CancellationToken.None).ConfigureAwait(false);
        }
    }
}
