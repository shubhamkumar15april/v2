using Forge.Modularity;
using Forge.Modules.Reports.Application.Alerts;
using Forge.Modules.Reports.Application.Insights;

namespace Forge.Modules.Reports.Endpoints;

/// <summary>HTTP surface for the insights dashboard and owner alerts.</summary>
internal static class InsightsEndpoints
{
    public static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/insights/summary", async (HttpRequest request, GetInsightsSummary useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .WithForgeAccess(ForgeAccess.Management)
            .WithName("GetInsightsSummary")
            .WithTags("Reports")
            .WithSummary("Cash, expenses and attendance for a period, and what needs attention today.");

        api.MapGet("/alerts", async (HttpRequest request, GetOwnerAlerts useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .WithForgeAccess(ForgeAccess.Management)
            .WithName("GetOwnerAlerts")
            .WithTags("Reports")
            .WithSummary("Expiring plans, overdue dues, members without a plan and failed payments.");
    }
}
