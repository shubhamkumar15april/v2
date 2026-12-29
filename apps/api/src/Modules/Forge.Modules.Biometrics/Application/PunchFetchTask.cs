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
public sealed class PunchFetchTask(IBiometricStore store, BiometricPunchFetcher fetcher, BranchRuns runs, IClock clock, ILogger<PunchFetchTask> logger)
    : IRecurringTask
{
    public const string JobId = "forge-punch-fetch";
    public const string RecordedBy = "system:door-punches";

    public string Id => JobId;

    public string Cron => "*/5 * * * *";

    public string Queue => "integrations";

    public async Task<int> RunAsync(CancellationToken cancellationToken) =>
        await runs.RunAsync<PunchFetchTask, BranchInfo>(
            await store.BranchesWithGatewayAsync(cancellationToken).ConfigureAwait(false), branch => branch.Id, (task, branch, ct) => task.FetchAsync(branch, ct), cancellationToken)
            .ConfigureAwait(false);

    /// <summary>
    /// The days to fetch: today, and yesterday for a punch just before midnight or one the gateway got late. The gateway
    /// answers in whole days, so yesterday is asked for once an hour, and in every run of the gym's first hour of the day.
    /// </summary>
    public static IReadOnlyList<string> DaysToFetch(string timeZone, Instant now)
    {
        var today = GymCalendar.GymDay(timeZone, now);
        var hourly = now.InUtc().Minute / 5 == 1;
        return hourly || GymCalendar.GymDay(timeZone, now - Duration.FromHours(1)) != today
            ? [GymCalendar.GymDay(timeZone, now - Duration.FromDays(1)), today]
            : [today];
    }

    /// <summary>One request a day fetched, so an answer stays well under the size limit.</summary>
    private async Task<int> FetchAsync(BranchInfo branch, CancellationToken cancellationToken)
    {
        var inserted = 0;
        Exception? failure = null;
        foreach (var day in DaysToFetch(branch.TimeZone, clock.GetCurrentInstant()))
        {
            try
            {
                var result = await fetcher.FetchAsync(
                    branch,
                    new PunchWindow(day, day, null, null, 5),
                    new PunchRecorder(RecordedBy, AuditActor.System(branch.Id), AuditEmpty: false),
                    cancellationToken).ConfigureAwait(false);
                inserted += result.Inserted;
            }
#pragma warning disable CA1031 // Yesterday must not keep today's check-ins out; the failure is shown below.
            catch (Exception ex) when (ex is not OperationCanceledException)
#pragma warning restore CA1031
            {
                logger.LogError(ex, "Fetching door punches failed for branch {BranchId}", branch.Id);
                failure ??= ex;
                if (ex is ForgeProblemException { Code: "biometric-gateway-unreachable" })
                {
                    // A silent gateway will not answer for today either.
                    break;
                }
            }
        }

        if (failure is null)
        {
            await store.ConfirmConnectorAsync(branch.Id, cancellationToken).ConfigureAwait(false);
        }
        else
        {
            var reason = failure is ForgeProblemException ? failure.Message : "Fetching door punches failed.";
            await store.TouchConnectorAsync(branch.Id, clock.GetCurrentInstant(), reason.Length > 200 ? reason[..200] : reason, cancellationToken)
                .ConfigureAwait(false);
        }

        return inserted;
    }
}
