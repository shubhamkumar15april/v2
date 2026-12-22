using Forge.Modularity;
using Forge.Modules.Leads.Application.Leads;
using Forge.Modules.Leads.Application.Renewals;
using Forge.Modules.Leads.Endpoints;
using Forge.Modules.Leads.Infrastructure;

namespace Forge.Modules.Leads;

/// <summary>
/// Port of apps/web/src/server/features/leads.ts: leads, the funnel, activities, conversion and renewal follow-ups (all 10
/// operations). Enabled by <c>Forge:Migration:Modules:Leads</c>.
/// </summary>
public sealed class LeadsModule : IForgeModule
{
    public string Name => "Leads";

    public void AddServices(IServiceCollection services)
    {
        services.AddScoped<ILeadStore, LeadStore>();
        services.AddScoped<ListLeads>();
        services.AddScoped<GetLead>();
        services.AddScoped<ConvertLead>();
        services.AddScoped<CreateLead>();
        services.AddScoped<UpdateLead>();
        services.AddScoped<MoveLead>();
        services.AddScoped<AddLeadActivity>();

        services.AddScoped<IRenewalStore, RenewalStore>();
        services.AddScoped<ListRenewals>();
        services.AddScoped<CreateFollowUp>();
        services.AddScoped<CloseFollowUp>();
    }

    public void MapEndpoints(RouteGroupBuilder api)
    {
        ArgumentNullException.ThrowIfNull(api);
        LeadEndpoints.Map(api);
    }
}
