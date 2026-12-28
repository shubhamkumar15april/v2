using Forge.Application.Abstractions;
using Microsoft.Extensions.Diagnostics.HealthChecks;

namespace Forge.Api.Hosting;

/// <summary>Readiness probe (<c>/readyz</c>) for orchestrators; independent of the contract endpoint <c>/api/v1/health</c>.</summary>
internal sealed class DatabaseReadinessCheck(IDatabaseHealthProbe probe) : IHealthCheck
{
    public async Task<HealthCheckResult> CheckHealthAsync(HealthCheckContext context, CancellationToken cancellationToken = default)
    {
        try
        {
            await probe.SchemaIsCurrentAsync(cancellationToken).ConfigureAwait(false);
            return HealthCheckResult.Healthy();
        }
#pragma warning disable CA1031 // A failed probe must report Unhealthy rather than throw.
        catch (Exception ex)
#pragma warning restore CA1031
        {
            return HealthCheckResult.Unhealthy("Database unreachable.", ex);
        }
    }
}
