using Forge.Modularity;
using Forge.Modules.Reports.Application.Insights;

namespace Forge.Modules.Reports.Endpoints;

/// <summary>HTTP surface for the insights dashboard reads.</summary>
internal static class InsightsEndpoints
{
    public static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/insights/summary", async (HttpRequest request, GetInsightsSummary useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .WithForgeAccess(ForgeAccess.Management)
            .WithName("GetInsightsSummary")
            .WithTags("Reports")
            .WithSummary("Cash, expenses and attendance for a period.");

        api.MapGet("/insights/attention-list", async (GetAttentionList useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(ct).ConfigureAwait(false)))
            .WithForgeAccess(ForgeAccess.Management)
            .WithName("GetInsightsAttentionList")
            .WithTags("Reports")
            .WithSummary("Rule-based counts of items needing attention today.");
    }
}
