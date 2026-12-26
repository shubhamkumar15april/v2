using Forge.Modularity;
using Forge.Modules.Organization.Application;
using Forge.Modules.Organization.Application.Audit;
using Forge.Modules.Organization.Application.Branches;
using Forge.Modules.Organization.Application.Overview;
using Forge.Modules.Organization.Application.Preferences;
using Forge.Modules.Organization.Application.Settings;
using Forge.Modules.Organization.Application.Shifts;
using Forge.Modules.Organization.Endpoints;
using Forge.Modules.Organization.Infrastructure;

namespace Forge.Modules.Organization;

/// <summary>
/// Port of the organization half of apps/web/src/server/features/admin.ts: overview, branches, settings, workspace
/// preferences and the audit log, plus the staff shifts of backoffice.ts (14 operations). Accounts (/users)
/// move with Identity; the parts a page asks for with include come from the page composer. Enabled by <c>Forge:Migration:Modules:Organization</c>.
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
        services.AddScoped<BranchEditor>();
        services.AddScoped<UpdateBranch>();
        services.AddScoped<ListBranchHistory>();
        services.AddScoped<GetBranchOverview>();
        services.AddScoped<SettingsReader>();
        services.AddScoped<GetSettings>();
        services.AddScoped<UpdateSettings>();
        services.AddScoped<WorkspacePreferenceService>();
        services.AddScoped<ListAuditEvents>();
        services.AddScoped<IShiftStore, ShiftStore>();
        services.AddScoped<StaffShifts>();
    }

    public void MapEndpoints(RouteGroupBuilder api)
    {
        ArgumentNullException.ThrowIfNull(api);
        OrganizationEndpoints.Map(api);
    }
}
