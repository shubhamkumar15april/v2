using Forge.Application.Abstractions;
using Forge.Application.Common;
using NodaTime;

namespace Forge.Modules.Health;

/// <summary>Use case behind <c>GET /api/v1/health</c> (registry.ts health route).</summary>
public sealed class GetHealth(IDatabaseHealthProbe probe, IClock clock)
{
    public async Task<HealthStatus> ExecuteAsync(CancellationToken cancellationToken)
    {
        var current = await probe.SchemaIsCurrentAsync(cancellationToken).ConfigureAwait(false);
        return new HealthStatus("ok", "connected", current ? "current" : "behind", FormatJsTimestamp(clock.GetCurrentInstant()));
    }

    /// <summary>Formats like JavaScript <c>Date.prototype.toISOString()</c> (millisecond precision, <c>Z</c>).</summary>
    public static string FormatJsTimestamp(Instant instant) => JsTimestamp.Format(instant);
}
