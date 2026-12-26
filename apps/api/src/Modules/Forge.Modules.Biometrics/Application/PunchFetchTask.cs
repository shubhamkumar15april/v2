using Forge.Application.Abstractions;
using Forge.Application.Jobs;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Problems;
using Microsoft.Extensions.Logging;
using NodaTime;

namespace Forge.Modules.Biometrics.Application;

/// <summary>
/// Forge.Worker job <c>forge-punch-fetch</c> (every 5 minutes): the same fetch the desk runs by hand, for every branch
/// whose door gateway is switched on (scheduled-jobs.ts in the BFF). Branches are isolated: a failure is logged and
/// shown on that connection, and the others still run.
/// </summary>
public sealed class PunchFetchTask(IBiometricStore store, BiometricPunchFetcher fetcher, IClock clock, ILogger<PunchFetchTask> logger)
    : IRecurringTask
{
    public const string JobId = "forge-punch-fetch";
    public const string RecordedBy = "system:door-punches";

    public string Id => JobId;

    public string Cron => "*/5 * * * *";

    public string Queue => "integrations";

    public async Task<int> RunAsync(CancellationToken cancellationToken)
    {
        var inserted = 0;
        foreach (var branch in await store.BranchesWithGatewayAsync(cancellationToken).ConfigureAwait(false))
        {
            try
            {
                // Yesterday and today, so a punch just before midnight or during a short gateway outage is not lost.
                var now = clock.GetCurrentInstant();
                var window = new PunchWindow(
                    GymCalendar.GymDay(branch.TimeZone, now - Duration.FromDays(1)), GymCalendar.GymDay(branch.TimeZone, now), null, null, 5);
                var result = await fetcher.FetchAsync(
                    branch, window, new PunchRecorder(RecordedBy, AuditActor.System(branch.Id), AuditEmpty: false), cancellationToken).ConfigureAwait(false);
                await store.ConfirmConnectorAsync(branch.Id, cancellationToken).ConfigureAwait(false);
                inserted += result.Inserted;
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logger.LogError(ex, "Fetching door punches failed for branch {BranchId}", branch.Id);
                var reason = ex is ForgeProblemException ? ex.Message : "Fetching door punches failed.";
                await store.TouchConnectorAsync(branch.Id, clock.GetCurrentInstant(), reason.Length > 200 ? reason[..200] : reason, cancellationToken)
                    .ConfigureAwait(false);
            }
        }

        return inserted;
    }
}
