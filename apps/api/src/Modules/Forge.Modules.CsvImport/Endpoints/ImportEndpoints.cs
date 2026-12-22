using Forge.Modularity;
using Forge.Modules.CsvImport.Application.Previews;
using Forge.SharedKernel.Problems;
using Microsoft.AspNetCore.Http.Features;

namespace Forge.Modules.CsvImport.Endpoints;

/// <summary>HTTP surface for the two-stage member CSV import (imports.ts).</summary>
internal static class ImportEndpoints
{
    private const int WireLimit = MemberCsv.MaxBytes + 65536;

    public static void Map(RouteGroupBuilder api)
    {
        api.MapPost("/imports/members/preview", async (HttpRequest request, PreviewMemberImport useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(await ReadCsvAsync(request, ct).ConfigureAwait(false), ct).ConfigureAwait(false)))
            .Accepts<string>("text/csv", "multipart/form-data")
            .WithForgeAccess(ForgeAccess.Management)
            .Describe("PreviewMemberCsvImport", "Validate a member CSV (raw text/csv or a multipart file, at most 5 MiB) and store a two-hour preview.");

        api.MapPost("/imports/{id}/apply", async (string id, HttpRequest request, ApplyMemberImport useCase, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false);
                var response = await useCase.ExecuteAsync(
                    id, input, request.Headers["Idempotency-Key"].ToString(), request.Path.Value ?? string.Empty, ct).ConfigureAwait(false);
                return Results.Json(response.Body, statusCode: response.Status);
            })
            .Produces<ImportApplied>()
            .WithForgeAccess(ForgeAccess.Owners)
            .Describe("ApplyMemberCsvImport", "Create the members of a validated preview (Owner; Idempotency-Key required).");
    }

    /// <summary>
    /// Reads the upload the way the BFF and edge function did: a declared or streamed size over the limit is rejected
    /// before parsing; a multipart body contributes its first file.
    /// </summary>
    private static async Task<byte[]> ReadCsvAsync(HttpRequest request, CancellationToken ct)
    {
        var isForm = request.ContentType?.StartsWith("multipart/form-data;", StringComparison.Ordinal) == true;
        var limit = isForm ? WireLimit : MemberCsv.MaxBytes;
        if (request.ContentLength == 0 || request.HttpContext.Features.Get<IHttpRequestBodyDetectionFeature>()?.CanHaveBody == false)
        {
            throw Problem.Invalid("CSV file upload required.");
        }

        if (request.ContentLength > limit)
        {
            throw Problem.Invalid("CSV exceeds 5 MiB limit.");
        }

        using var buffer = new MemoryStream();
        var chunk = new byte[81920];
        int read;
        while ((read = await request.Body.ReadAsync(chunk, ct).ConfigureAwait(false)) > 0)
        {
            if (buffer.Length + read > limit)
            {
                throw Problem.Invalid("CSV exceeds 5 MiB limit.");
            }

            buffer.Write(chunk, 0, read);
        }

        var data = isForm ? await FirstFileAsync(request, buffer, ct).ConfigureAwait(false) : buffer.ToArray();
        return data.Length is > 0 and <= MemberCsv.MaxBytes ? data : throw Problem.Invalid("CSV file must be between 1 byte and 5 MiB.");
    }

    private static async Task<byte[]> FirstFileAsync(HttpRequest request, MemoryStream buffer, CancellationToken ct)
    {
        buffer.Position = 0;
        request.Body = buffer;
        IFormFileCollection files;
        try
        {
            files = (await request.ReadFormAsync(ct).ConfigureAwait(false)).Files;
        }
        catch (Exception error) when (error is InvalidDataException or IOException or BadHttpRequestException)
        {
            throw Problem.Invalid("Malformed multipart CSV upload.");
        }

        var file = files.Count > 0 ? files[0] : null;
        if (file is null || file.Length is 0 or > MemberCsv.MaxBytes)
        {
            throw Problem.Invalid("CSV file must be between 1 byte and 5 MiB.");
        }

        using var content = new MemoryStream((int)file.Length);
        await file.CopyToAsync(content, ct).ConfigureAwait(false);
        return content.ToArray();
    }

    private static RouteHandlerBuilder Describe(this RouteHandlerBuilder builder, string operationId, string summary) =>
        builder.WithName(operationId).WithTags("Imports").WithSummary(summary);
}
