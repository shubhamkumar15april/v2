using System.Diagnostics;
using Forge.Infrastructure.Persistence;
using Hangfire;
using Microsoft.Extensions.Logging;

namespace Forge.Infrastructure.Jobs;

/// <summary>
/// Replaces the pg_cron job <c>forge-maintenance</c> (<c>*/15 * * * *</c> → <c>SELECT forge.run_maintenance()</c>).
/// The routine is called unchanged: membership lifecycle, per-branch ledger reconciliation, and expiry clean-up of
/// exports, import previews, throttles, idempotency records, MFA challenges and old sessions.
/// A session-level advisory lock makes overlapping runs (including a stray pg_cron run during cutover) harmless.
/// </summary>
public sealed class MaintenanceJob(ForgeDataSources dataSources, ILogger<MaintenanceJob> logger)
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
        await using var connection = await dataSources.Jobs.OpenConnectionAsync(cancellationToken).ConfigureAwait(false);
        await using (var lockCommand = connection.CreateCommand())
        {
            lockCommand.CommandText = "SELECT pg_try_advisory_lock(hashtext(@key))";
            lockCommand.Parameters.AddWithValue("key", LockKey);
            if (await lockCommand.ExecuteScalarAsync(cancellationToken).ConfigureAwait(false) is not true)
            {
                logger.LogWarning("Skipping maintenance run: another runner holds the {LockKey} lock", LockKey);
                return;
            }
        }

        var stopwatch = Stopwatch.StartNew();
        try
        {
            await using var command = connection.CreateCommand();
            command.CommandText = "SELECT forge.run_maintenance()";
            command.CommandTimeout = 600;
            await command.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
            logger.LogInformation("forge.run_maintenance() completed in {ElapsedMs} ms", stopwatch.ElapsedMilliseconds);
        }
        finally
        {
            await using var unlock = connection.CreateCommand();
            unlock.CommandText = "SELECT pg_advisory_unlock(hashtext(@key))";
            unlock.Parameters.AddWithValue("key", LockKey);
            await unlock.ExecuteScalarAsync(CancellationToken.None).ConfigureAwait(false);
        }
    }
}
