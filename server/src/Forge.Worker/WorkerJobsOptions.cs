namespace Forge.Worker;

/// <summary>Worker configuration (section <c>Forge:Jobs</c>).</summary>
public sealed class WorkerJobsOptions
{
    public const string SectionName = "Forge:Jobs";

    /// <summary>Hangfire worker threads.</summary>
    public int WorkerCount { get; set; } = 4;

    public MaintenanceJobOptions Maintenance { get; set; } = new();

    public DashboardOptionsSection Dashboard { get; set; } = new();

    public sealed class MaintenanceJobOptions
    {
        /// <summary>
        /// Off by default: enable only in the cutover window after <c>SELECT cron.unschedule('forge-maintenance')</c>
        /// (docs/migration/HangfireMigrationPlan.md §4). The advisory lock still prevents overlapping runs.
        /// </summary>
        public bool Enabled { get; set; }
    }

    public sealed class DashboardOptionsSection
    {
        public bool Enabled { get; set; }

        public string Path { get; set; } = "/ops/jobs";
    }
}
