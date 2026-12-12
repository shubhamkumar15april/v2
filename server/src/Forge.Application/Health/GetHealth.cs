using System.Globalization;
using Forge.Application.Abstractions;
using NodaTime;

namespace Forge.Application.Health;

/// <summary>Use case behind <c>GET /api/v1/health</c> (registry.ts health route).</summary>
public sealed class GetHealth(IDatabaseHealthProbe probe, IClock clock)
{
    public async Task<HealthStatus> ExecuteAsync(CancellationToken cancellationToken)
    {
        await probe.CheckAsync(cancellationToken).ConfigureAwait(false);
        return new HealthStatus("ok", "connected", FormatJsTimestamp(clock.GetCurrentInstant()));
    }

    /// <summary>Formats like JavaScript <c>Date.prototype.toISOString()</c> (millisecond precision, <c>Z</c>).</summary>
    public static string FormatJsTimestamp(Instant instant) =>
        instant.ToDateTimeUtc().ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
}
