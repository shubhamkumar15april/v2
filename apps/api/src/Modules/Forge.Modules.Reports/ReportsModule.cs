using Forge.Application.Jobs;
using Forge.Modularity;
using Forge.Modules.Reports.Application.Alerts;
using Forge.Modules.Reports.Application.Analytics;
using Forge.Modules.Reports.Application.Exports;
using Forge.Modules.Reports.Application.Insights;
using Forge.Modules.Reports.Endpoints;
using Forge.Modules.Reports.Infrastructure;

namespace Forge.Modules.Reports;

/// <summary>
/// Port of apps/web/src/server/features/reports.ts (the insights summary and the report exports) and of the owner alerts
/// in alerts.ts (3 operations). Enabled by <c>Forge:Migration:Modules:Reports</c>.
/// </summary>
public sealed class ReportsModule : IForgeModule
{
    public string Name => "Reports";

    public void AddServices(IServiceCollection services)
    {
        services.AddScoped<IInsightsStore, InsightsStore>();
        services.AddScoped<GetInsightsSummary>();
        services.AddScoped<IReportStore, ReportStore>();
        services.AddHttpClient(AnalyticsReports.HttpClientName, client => client.Timeout = Timeout.InfiniteTimeSpan)
            .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false, UseCookies = false });
        services.AddScoped<IAnalyticsReports, AnalyticsReports>();
        services.AddScoped<ExportReport>();
        services.AddScoped<IAlertStore, AlertStore>();
        services.AddScoped<GetOwnerAlerts>();
        services.AddScoped<JobHealthTask>();
        services.AddScoped<IRecurringTask>(sp => sp.GetRequiredService<JobHealthTask>());
    }

    public void MapEndpoints(RouteGroupBuilder api)
    {
        ArgumentNullException.ThrowIfNull(api);
        InsightsEndpoints.Map(api);
        ReportEndpoints.Map(api);
    }
}
