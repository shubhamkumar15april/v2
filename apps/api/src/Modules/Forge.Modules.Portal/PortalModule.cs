using Forge.Modularity;
using Forge.Modules.Portal.Application;
using Forge.Modules.Portal.Endpoints;
using Forge.Modules.Portal.Infrastructure;

namespace Forge.Modules.Portal;

/// <summary>
/// Port of apps/web/src/server/features/portal.ts (13 operations: workout plans, health consent, <c>frg_hd1</c>-encrypted
/// assessments, member and trainer portals). Enabled by <c>Forge:Migration:Modules:Portal</c>.
/// </summary>
public sealed class PortalModule : IForgeModule
{
    public string Name => "Portal";

    public void AddServices(IServiceCollection services)
    {
        services.AddScoped<IPortalStore, PortalStore>();
        services.AddScoped<HealthMembers>();
        services.AddScoped<ListWorkoutPlans>();
        services.AddScoped<WriteWorkoutPlan>();
        services.AddScoped<PublishWorkoutVersion>();
        services.AddScoped<HealthRecords>();
        services.AddScoped<Portals>();
    }

    public void MapEndpoints(RouteGroupBuilder api)
    {
        ArgumentNullException.ThrowIfNull(api);
        PortalEndpoints.Map(api);
    }
}
