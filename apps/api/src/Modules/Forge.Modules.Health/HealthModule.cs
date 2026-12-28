using Forge.Modularity;

namespace Forge.Modules.Health;

/// <summary>
/// <c>GET /api/v1/health</c> — public database connectivity check (registry.ts). Response:
/// <c>{ status: "ok", database: "connected", schema: "current" | "behind", timestampUtc }</c>; failure: 503 <c>service-unavailable</c>
/// "Database connectivity check failed.". Not rate limited, no CSRF, no session.
/// </summary>
public sealed class HealthModule : IForgeModule
{
    public string Name => "Health";

    public void AddServices(IServiceCollection services) => services.AddScoped<GetHealth>();

    public void MapEndpoints(RouteGroupBuilder api)
    {
        ArgumentNullException.ThrowIfNull(api);
        api.MapGet("/health", async (GetHealth useCase, CancellationToken ct) => TypedResults.Ok(await useCase.ExecuteAsync(ct).ConfigureAwait(false)))
            .WithForgeAccess(ForgeAccess.Public)
            .WithName("GetHealth")
            .WithTags("Platform")
            .WithSummary("Database connectivity health check.")
            .Produces<HealthStatus>()
            .ProducesProblem(StatusCodes.Status503ServiceUnavailable);
    }
}
