using Forge.Modularity;
using Forge.Modules.Reports.Application.Exports;
using Forge.Modules.Reports.Application.Insights;
using Forge.Modules.Reports.Endpoints;
using Forge.Modules.Reports.Infrastructure;

namespace Forge.Modules.Reports;

/// <summary>
/// Port of apps/web/src/server/features/reports.ts. Ported: the insights summary and attention list.
/// <c>GET /reports/{name}</c> stays on the legacy BFF until the reports throttle and <c>member_access_status</c>
/// (wave C) are ported.
/// </summary>
public sealed class ReportsModule : IForgeModule
{
    public string Name => "Reports";

    public void AddServices(IServiceCollection services)
    {
        services.AddScoped<IInsightsStore, InsightsStore>();
        services.AddScoped<GetInsightsSummary>();
        services.AddScoped<GetAttentionList>();
        services.AddScoped<IReportStore, ReportStore>();
        services.AddScoped<ExportReport>();
    }

    public void MapEndpoints(RouteGroupBuilder api)
    {
        ArgumentNullException.ThrowIfNull(api);
        InsightsEndpoints.Map(api);
        ReportEndpoints.Map(api);
    }
}
