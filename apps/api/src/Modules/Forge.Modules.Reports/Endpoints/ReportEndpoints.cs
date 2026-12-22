using Forge.Modularity;
using Forge.Modules.Reports.Application.Exports;

namespace Forge.Modules.Reports.Endpoints;

/// <summary>GET /reports/{name}: JSON (at most 2000 rows) or a streamed CSV download.</summary>
internal static class ReportEndpoints
{
    public static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/reports/{name}", async (string name, HttpRequest request, ExportReport useCase, CancellationToken ct) =>
                await useCase.ExecuteAsync(name, request.QueryValues(), ct).ConfigureAwait(false) switch
                {
                    ReportCsv csv => CsvDownload.Create(csv.FileName, csv.Rows),
                    ReportJson json => Results.Json(json.Document),
                    _ => throw new InvalidOperationException("Unexpected report result."),
                })
            .Produces(StatusCodes.Status200OK, contentType: "application/json")
            .Produces(StatusCodes.Status200OK, contentType: "text/csv")
            .WithForgeAccess(ForgeAccess.Management)
            .WithName("GenerateReport")
            .WithTags("Reports")
            .WithSummary("Run a named report for a date window (format=json, capped at 2000 rows, or format=csv).");
    }
}
