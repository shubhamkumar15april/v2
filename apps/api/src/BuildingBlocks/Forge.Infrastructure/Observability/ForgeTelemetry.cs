using System.Diagnostics.Metrics;

namespace Forge.Infrastructure.Observability;

/// <summary>
/// Forge's own metrics (meter <c>Forge</c>). Exported through OpenTelemetry; in Grafana Cloud they appear as
/// <c>forge_job_runs_total</c>, <c>forge_job_duration_seconds</c> and <c>forge_job_last_success_unixtime_seconds</c>.
/// Labels never carry personal data or ids, only job names and outcomes.
/// </summary>
public static class ForgeTelemetry
{
    public const string MeterName = "Forge";

    /// <summary>Not <c>job</c>: Prometheus sets that label itself, to the service, and would drop ours.</summary>
    public const string JobLabel = "job_name";

    private static readonly Meter Meter = new(MeterName);
    private static readonly Dictionary<string, long> LastSuccess = new(StringComparer.Ordinal);
    private static readonly Lock Gate = new();

    private static readonly Counter<long> JobRuns = Meter.CreateCounter<long>(
        "forge.job.runs", unit: "{run}", description: "Background job runs by job and outcome (success, skipped, failed).");

    private static readonly Histogram<double> JobDuration = Meter.CreateHistogram<double>(
        "forge.job.duration", unit: "s", description: "Background job run time.");

    private static readonly ObservableGauge<long> JobLastSuccess = Meter.CreateObservableGauge(
        "forge.job.last_success_unixtime", ObserveLastSuccess, unit: "s",
        description: "Unix time of the last successful run per job; alert when it stops advancing.");

    /// <summary>Records one job run. <paramref name="outcome"/> is <c>success</c>, <c>skipped</c> or <c>failed</c>.</summary>
    public static void RecordJob(string job, string outcome, TimeSpan duration, DateTimeOffset finishedAt)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(job);
        ArgumentException.ThrowIfNullOrWhiteSpace(outcome);
        var tags = new KeyValuePair<string, object?>[] { new(JobLabel, job), new("outcome", outcome) };
        JobRuns.Add(1, tags);
        JobDuration.Record(duration.TotalSeconds, new KeyValuePair<string, object?>(JobLabel, job));
        if (outcome == "success")
        {
            lock (Gate)
            {
                LastSuccess[job] = finishedAt.ToUnixTimeSeconds();
            }
        }
    }

    private static IEnumerable<Measurement<long>> ObserveLastSuccess()
    {
        lock (Gate)
        {
            return [.. LastSuccess.Select(pair => new Measurement<long>(pair.Value, new KeyValuePair<string, object?>(JobLabel, pair.Key)))];
        }
    }

    private static long _capacityLevel;
    private static long _databaseSizePermille;
    private static long _connectionPermille;

    private static readonly ObservableGauge<long> CapacityLevelGauge = Meter.CreateObservableGauge(
        "forge.capacity.level", () => Interlocked.Read(ref _capacityLevel), unit: "{level}",
        description: "0 normal, 1 warning, 2 locked (writes paused).");

    private static readonly ObservableGauge<double> DatabaseSizeGauge = Meter.CreateObservableGauge(
        "forge.capacity.database_size_ratio", () => Interlocked.Read(ref _databaseSizePermille) / 1000d, unit: "1",
        description: "Database size as a fraction of Forge:Capacity:DatabaseSizeLimitMb (0 when no limit is set).");

    private static readonly ObservableGauge<double> ConnectionGauge = Meter.CreateObservableGauge(
        "forge.capacity.connection_ratio", () => Interlocked.Read(ref _connectionPermille) / 1000d, unit: "1",
        description: "Database connections in use as a fraction of max_connections.");

    private static readonly Counter<long> SecurityEvents = Meter.CreateCounter<long>(
        "forge.security.events", unit: "{event}",
        description: "Refused or suspicious API requests by problem code (unauthenticated, forbidden, csrf-validation-failed, rate-limit-exceeded, method-not-allowed, invalid-credentials, ...).");

    /// <summary>Problem codes counted as security events. Labels carry only the code and the HTTP method.</summary>
    public static readonly IReadOnlySet<string> SecurityProblemCodes = new HashSet<string>(StringComparer.Ordinal)
    {
        "unauthenticated", "forbidden", "csrf-validation-failed", "rate-limit-exceeded", "method-override-forbidden",
        "method-not-allowed", "invalid-path", "invalid-credentials", "step-up-required", "mfa-step-up-required",
        "password-change-required", "two-step-setup-required", "temporary-password-expired", "invalid-api-key", "operation-not-public", "insufficient-scope",
    };

    /// <summary>Counts one refused request when <paramref name="code"/> is a security problem code; returns whether it was.</summary>
    public static bool RecordSecurityEvent(string code, string method)
    {
        if (!SecurityProblemCodes.Contains(code))
        {
            return false;
        }

        SecurityEvents.Add(1, new KeyValuePair<string, object?>("code", code), new KeyValuePair<string, object?>("method", method));
        return true;
    }

    /// <summary>Latest capacity evaluation, exported as gauges for Grafana alerts.</summary>
    public static void RecordCapacity(int level, double databaseSizeRatio, double connectionRatio)
    {
        Interlocked.Exchange(ref _capacityLevel, level);
        Interlocked.Exchange(ref _databaseSizePermille, (long)Math.Round(databaseSizeRatio * 1000));
        Interlocked.Exchange(ref _connectionPermille, (long)Math.Round(connectionRatio * 1000));
    }

    internal static IReadOnlyList<object> CapacityGauges => [CapacityLevelGauge, DatabaseSizeGauge, ConnectionGauge];

    // Keeps the gauge instance rooted for the process lifetime.
    internal static ObservableGauge<long> LastSuccessGauge => JobLastSuccess;
}
