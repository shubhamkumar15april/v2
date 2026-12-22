using Forge.Modularity;
using Forge.Modules.Organization.Application;
using Forge.Modules.Organization.Application.Audit;
using Forge.Modules.Organization.Application.Branches;
using Forge.Modules.Organization.Application.Overview;
using Forge.Modules.Organization.Application.Preferences;
using Forge.Modules.Organization.Application.Settings;
using Forge.Modules.Organization.Endpoints;
using Forge.Modules.Organization.Infrastructure;

namespace Forge.Modules.Organization;

/// <summary>
/// Port of the organization half of apps/web/src/server/features/admin.ts: overview, branches, settings, workspace
/// preferences and the audit log (10 operations). Accounts (/users) move with Identity; /overview/workspace waits for
/// Members and Billing because it composes their lists. Enabled by <c>Forge:Migration:Modules:Organization</c>.
/// </summary>
public sealed class OrganizationModule : IForgeModule
{
    public string Name => "Organization";

    public void AddServices(IServiceCollection services)
    {
        services.AddScoped<IOrganizationStore, OrganizationStore>();
        services.AddScoped<GetOverview>();
        services.AddScoped<ListBranches>();
        services.AddScoped<CreateBranch>();
        services.AddScoped<SettingsReader>();
        services.AddScoped<GetSettings>();
        services.AddScoped<UpdateSettings>();
        services.AddScoped<WorkspacePreferenceService>();
        services.AddScoped<ListAuditEvents>();
    }

    public void MapEndpoints(RouteGroupBuilder api)
    {
        ArgumentNullException.ThrowIfNull(api);
        OrganizationEndpoints.Map(api);
    }
}
