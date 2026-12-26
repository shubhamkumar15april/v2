using Forge.Modularity;
using Forge.Modules.Privacy.Application.Exports;
using Forge.Modules.Privacy.Application.Retention;

namespace Forge.Modules.Privacy.Endpoints;

/// <summary>
/// HTTP surface for retention and member privacy exports (privacy.ts), owners only. The reconciliation-incident
/// operations from the same BFF file live in the Billing module, which owns ledger reconciliation.
/// </summary>
internal static class PrivacyEndpoints
{
    public static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/retention/due", async (HttpRequest request, ListRetentionDue useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListRetentionDue", "Members whose assessments are due for retention deletion.");

        api.MapPost("/retention/legal-holds", async (HttpRequest request, CreateLegalHold useCase, CancellationToken ct) =>
            {
                var hold = await useCase.ExecuteAsync(await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct).ConfigureAwait(false);
                return TypedResults.Created($"{ApiPaths.Prefix}/retention/due", hold);
            })
            .Describe("CreateLegalHold", "Place a legal hold that keeps a member's assessments.");

        api.MapPost("/retention/confirm-delete", async (HttpRequest request, ConfirmRetentionDelete useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct).ConfigureAwait(false)))
            .Describe("ConfirmRetentionDelete", "Wipe due assessments for the selected members (Owner step-up).");

        api.MapPost("/members/{id}/privacy-export", async (string id, CreatePrivacyExport useCase, CancellationToken ct) =>
            {
                var export = await useCase.ExecuteAsync(id, ct).ConfigureAwait(false);
                return TypedResults.Created($"{ApiPaths.Prefix}/privacy-exports/{export.Token}", export);
            })
            .Describe("CreatePrivacyExportArtifact", "Prepare a one-hour CSV export of a member's personal data.");

        api.MapGet("/privacy-exports/{token}", async (string token, DownloadPrivacyExport useCase, CancellationToken ct) =>
            {
                var file = await useCase.ExecuteAsync(token, ct).ConfigureAwait(false);
                return CsvDownload.Create(file.FileName, file.Rows);
            })
            .Produces(StatusCodes.Status200OK, contentType: "text/csv")
            .Describe("DownloadPrivacyExportArtifact", "Download a prepared member privacy export.");
    }

    private static RouteHandlerBuilder Describe(this RouteHandlerBuilder builder, string operationId, string summary) =>
        builder.WithForgeAccess(ForgeAccess.Owners).WithName(operationId).WithTags("Privacy").WithSummary(summary);
}
