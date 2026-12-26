using Forge.Modularity;
using Forge.Modules.Workspaces.Endpoints;

namespace Forge.Modules.Workspaces;

/// <summary>
/// Page reads put together from other operations (page-includes.ts and workspaces.ts). <c>Forge:Migration:Modules:Workspaces</c>
/// enables the read for Enroll and pay, after the modules it reads from; <see cref="AddPageIncludes"/> applies to every
/// page read .NET serves, whatever the flag, because it belongs to those operations.
/// </summary>
public sealed class WorkspacesModule : IForgeModule
{
    public string Name => "Workspaces";

    public void AddServices(IServiceCollection services) => services.AddScoped<PageComposer>();

    public void MapEndpoints(RouteGroupBuilder api)
    {
        ArgumentNullException.ThrowIfNull(api);
        WorkspaceEndpoints.Map(api);
    }

    /// <summary>Lets the page reads mapped in <paramref name="api"/> take <c>include</c>.</summary>
    public static void AddPageIncludes(RouteGroupBuilder api)
    {
        ArgumentNullException.ThrowIfNull(api);
        PageIncludeFilter.AddTo(api);
    }
}
