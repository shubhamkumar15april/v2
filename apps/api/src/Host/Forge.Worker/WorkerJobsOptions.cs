namespace Forge.Worker;

/// <summary>Worker configuration (section <c>Forge:Jobs</c>).</summary>
public sealed class WorkerJobsOptions
{
    public const string SectionName = "Forge:Jobs";

    /// <summary>Hangfire worker threads.</summary>
    public int WorkerCount { get; set; } = 4;

    public MaintenanceJobOptions Maintenance { get; set; } = new();

    public DashboardOptionsSection Dashboard { get; set; } = new();

    /// <summary>
    /// Module recurring tasks by job id (<c>forge-reminder-dispatch</c>, <c>forge-punch-fetch</c>, <c>forge-auto-renew</c>, <c>forge-refund-check</c>, <c>forge-auth-erasure</c>). Each is off until
    /// enabled; a disabled task is removed from Hangfire at start-up.
    /// </summary>
    public Dictionary<string, RecurringTaskOptions> Recurring { get; set; } = new(StringComparer.Ordinal);

    public sealed class MaintenanceJobOptions
    {
        /// <summary>
        /// Off by default: enable only in the cutover window after <c>SELECT cron.unschedule('forge-maintenance')</c>
        /// (docs/migration/data-and-jobs.md §4). The advisory lock still prevents overlapping runs.
        /// </summary>
        public bool Enabled { get; set; }
    }

    public sealed class RecurringTaskOptions
    {
        public bool Enabled { get; set; }
    }

    public sealed class DashboardOptionsSection
    {
        public bool Enabled { get; set; }

        public string Path { get; set; } = "/ops/jobs";
    }
}
