using Forge.Application.Abstractions;
using Forge.Application.Jobs;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Problems;
using Microsoft.Extensions.Logging;
using NodaTime;

namespace Forge.Modules.Biometrics.Application;

/// <summary>
/// Forge.Worker job <c>forge-door-access</c> (every 5 minutes): finishes door changes and removals that a save could not,
/// and corrects devices that no longer match the records (<c>catchUpDoors()</c> in services/door-access.ts). A closed
/// branch is included: its doors must follow the records too. Branches are isolated: a failure is logged and shown on
/// that connection, and the others still run.
/// </summary>
public sealed class DoorAccessTask(
    IBiometricStore store, IBiometricGateway gateway, BiometricSupport support, BranchRuns runs, IClock clock, ILogger<DoorAccessTask> logger)
    : IRecurringTask
{
    public const string JobId = "forge-door-access";

    /// <summary>One run's share per branch; the rest waits for the next run.</summary>
    private const int RunLimit = 100;

    public string Id => JobId;

    public string Cron => "*/5 * * * *";

    public string Queue => "integrations";

    public async Task<int> RunAsync(CancellationToken cancellationToken) =>
        await runs.RunAsync<DoorAccessTask, BranchInfo>(
            await store.BranchesWithDoorsAsync(cancellationToken).ConfigureAwait(false), branch => branch.Id, (task, branch, ct) => task.CatchUpAsync(branch, ct), cancellationToken)
            .ConfigureAwait(false);

    private async Task<int> CatchUpAsync(BranchInfo branch, CancellationToken cancellationToken)
    {
        var corrected = 0;
        try
        {
            var connection = await support.ActiveConnectionAsync(branch.Id, cancellationToken).ConfigureAwait(false);
            corrected += await RemoveAsync(branch.Id, connection, cancellationToken).ConfigureAwait(false);
            corrected += await CorrectAsync(branch, connection, cancellationToken).ConfigureAwait(false);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            logger.LogError(ex, "Updating door access failed for branch {BranchId}", branch.Id);
            var reason = ex is ForgeProblemException ? ex.Message : "Updating door access failed.";
            await store.TouchConnectorAsync(branch.Id, clock.GetCurrentInstant(), BiometricSupport.Cut(reason, 200), cancellationToken)
                .ConfigureAwait(false);
        }

        return corrected;
    }

    private async Task<int> RemoveAsync(string branchId, BiometricConnection connection, CancellationToken ct)
    {
        var removed = 0;
        foreach (var user in await store.DueRemovalsAsync(branchId, RunLimit, ct).ConfigureAwait(false))
        {
            try
            {
                await gateway.DeleteUserAsync(connection, user.ExternalUserId, user.DeviceSerial, ct).ConfigureAwait(false);
            }
            catch (ForgeProblemException ex)
            {
                await store.PostponeRemovalAsync(branchId, user, BiometricSupport.Cut(support.Redact(ex.Message, connection), 500), ct).ConfigureAwait(false);
                if (Unreachable(ex))
                {
                    throw;
                }

                continue;
            }

            await store.CompleteRemovalAsync(branchId, user, ct).ConfigureAwait(false);
            removed += 1;
        }

        return removed;
    }

    private async Task<int> CorrectAsync(BranchInfo branch, BiometricConnection connection, CancellationToken ct)
    {
        var corrected = 0;
        var today = GymCalendar.GymDay(branch.TimeZone, clock.GetCurrentInstant());
        foreach (var mapping in await store.OutdatedMappingsAsync(branch.Id, today, branch.TimeZone, RunLimit, ct).ConfigureAwait(false))
        {
            var outcome = await support.SyncMappingAsync(connection, branch, mapping, ct).ConfigureAwait(false);
            if (outcome.Ok)
            {
                corrected += 1;
            }
            else if (outcome.Problem is { } problem && Unreachable(problem))
            {
                // One silent gateway answers nobody: the rest waits for the next run instead of for ten seconds each.
                throw problem;
            }
        }

        return corrected;
    }

    private static bool Unreachable(ForgeProblemException problem) => problem.Code == "biometric-gateway-unreachable";
}
