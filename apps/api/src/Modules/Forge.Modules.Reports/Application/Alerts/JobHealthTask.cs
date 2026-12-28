using Forge.Application.Jobs;
using Microsoft.Extensions.Logging;

namespace Forge.Modules.Reports.Application.Alerts;

/// <summary>
/// Forge.Worker job <c>forge-job-health</c> (hourly): one error in the log for each daily job that is late or failing
/// (scheduled-jobs.ts in the BFF), so an alert can be set on it. The owner's bell shows the same.
/// </summary>
public sealed class JobHealthTask(IAlertStore store, ILogger<JobHealthTask> logger) : IRecurringTask
{
    public const string JobId = "forge-job-health";

    public string Id => JobId;

    public string Cron => "0 * * * *";

    public string Queue => "default";

    public async Task<int> RunAsync(CancellationToken cancellationToken)
    {
        var troubled = await store.TroubledJobsAsync(cancellationToken).ConfigureAwait(false);
        foreach (var job in troubled)
        {
            logger.LogError("Background job {Job} of branch {BranchId} is {State} ({LastError})", job.Job, job.BranchId, job.State, job.LastError);
        }

        return troubled.Count;
    }
}
