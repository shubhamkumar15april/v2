using Forge.Modularity;
using Forge.Modules.Catalog.Application.Plans;
using Forge.Modules.Catalog.Application.Trainers;
using Forge.Modules.Catalog.Endpoints;
using Forge.Modules.Catalog.Infrastructure;

namespace Forge.Modules.Catalog;

/// <summary>
/// Port of apps/web/src/server/features/catalog.ts: trainers with availability, and plans with price versions
/// (13 operations). Enabled by <c>Forge:Migration:Modules:Catalog</c>.
/// </summary>
public sealed class CatalogModule : IForgeModule
{
    public string Name => "Catalog";

    public void AddServices(IServiceCollection services)
    {
        services.AddScoped<ITrainerStore, TrainerStore>();
        services.AddScoped<ListTrainers>();
        services.AddScoped<GetTrainer>();
        services.AddScoped<CreateTrainer>();
        services.AddScoped<UpdateTrainer>();
        services.AddScoped<ListTrainerAvailability>();
        services.AddScoped<AddTrainerAvailability>();
        services.AddScoped<RemoveTrainerAvailability>();

        services.AddScoped<IPlanStore, PlanStore>();
        services.AddScoped<ListPlans>();
        services.AddScoped<GetPlan>();
        services.AddScoped<CreatePlan>();
        services.AddScoped<UpdatePlan>();
        services.AddScoped<AddPlanVersion>();
        services.AddScoped<ArchivePlan>();
    }

    public void MapEndpoints(RouteGroupBuilder api)
    {
        ArgumentNullException.ThrowIfNull(api);
        CatalogEndpoints.Map(api);
    }
}
