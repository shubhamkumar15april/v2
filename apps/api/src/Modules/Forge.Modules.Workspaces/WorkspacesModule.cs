using Forge.Modularity;
using Forge.Modules.Workspaces.Application;
using Forge.Modules.Workspaces.Endpoints;

namespace Forge.Modules.Workspaces;

/// <summary>
/// Port of apps/web/src/server/api/workspaces.ts (2 composed screen reads). Enabled by
/// <c>Forge:Migration:Modules:Workspaces</c>, after every feed's own module is enabled.
/// </summary>
public sealed class WorkspacesModule : IForgeModule
{
    public string Name => "Workspaces";

    public void AddServices(IServiceCollection services) => services.AddScoped<WorkspaceComposer>();

    public void MapEndpoints(RouteGroupBuilder api)
    {
        ArgumentNullException.ThrowIfNull(api);
        WorkspaceEndpoints.Map(api);
    }
}
