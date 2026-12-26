using System.Security.Cryptography;
using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.CsvImport.Domain;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.CsvImport.Application.Previews;

/// <summary>The preview response (create_import_preview's JSON).</summary>
public sealed record ImportPreview(string PreviewId, int TotalRows, int ValidRowCount, int ErrorCount, IReadOnlyList<ImportRowError> Errors, string ExpiresAt);

/// <summary>The apply response (apply_import_preview's success JSON).</summary>
public sealed record ImportApplied(int CreatedCount, int SkippedCount, bool DuplicateFile);

/// <summary>
/// POST /imports/members/preview. Replaces the BFF's hop to the forge-csv-preview edge function: the CSV is checked
/// in-process, then stored as a two-hour preview.
/// </summary>
public sealed class PreviewMemberImport(
    ICurrentSession currentSession, IRequestThrottle throttle, ImportCountryCode countryCode, CreateImportPreview create)
{
    public async Task<ImportPreview> ExecuteAsync(byte[] data, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(data);
        var actor = currentSession.Require();
        await throttle.HitAsync("import-preview", actor.UserId, 10, ThrottleScope.Global, cancellationToken).ConfigureAwait(false);
        var country = await countryCode.GetAsync(actor.BranchId, actor.UserId, cancellationToken).ConfigureAwait(false)
            ?? throw Problem.Forbidden();
        var rows = MemberCsv.Rows(data, country);
        var hash = Convert.ToHexStringLower(SHA256.HashData(data));
        var result = await create.ExecuteAsync(actor.BranchId, actor.UserId, hash, rows, cancellationToken).ConfigureAwait(false);
        return new ImportPreview(
            result.PreviewId, result.TotalRows, result.ValidRowCount, result.ErrorCount, result.Errors, JsTimestamp.Format(result.ExpiresAt));
    }
}

/// <summary>POST /imports/{id}/apply (imports.ts <c>applyImport</c>): idempotent, audited unless the file was already applied.</summary>
public sealed class ApplyMemberImport(
    ICurrentSession currentSession,
    IRequestThrottle throttle,
    IIdempotencyService idempotency,
    ApplyImportPreview apply,
    IAuditWriter audit)
{
    public async Task<IdempotentResponse> ExecuteAsync(
        string previewId, JsonElement input, string? idempotencyKey, string path, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        if (Input.Get(input, "confirm") is not { ValueKind: JsonValueKind.True })
        {
            throw Problem.Invalid("Explicit confirmation (confirm: true) is required.");
        }

        var expected = (int)Input.WholeNumber(Input.Get(input, "expectedValidRowCount"), "expectedValidRowCount", 0, int.MaxValue);
        await throttle.HitAsync("import-apply", actor.UserId, 10, ThrottleScope.Global, cancellationToken).ConfigureAwait(false);
        return await idempotency.ExecuteAsync(
            idempotencyKey,
            "POST",
            path,
            input,
            async ct =>
            {
                var result = await apply.ExecuteAsync(actor.BranchId, previewId, expected, ct).ConfigureAwait(false);
                switch (result.Failure)
                {
                    case "not_found":
                        throw Problem.Missing("Import preview not found.");
                    case "expired":
                        throw Problem.Conflict("Import preview expired.");
                    case "count_mismatch":
                        throw Problem.Invalid($"Expected valid row count mismatch ({result.Expected}).");
                }

                if (!result.DuplicateFile)
                {
                    await audit.WriteAsync(
                        "import.members_applied",
                        "import_preview",
                        previewId,
                        new Dictionary<string, object?> { ["createdCount"] = result.CreatedCount, ["skippedCount"] = result.SkippedCount },
                        cancellationToken: ct).ConfigureAwait(false);
                }

                return new IdempotentResponse(200, new ImportApplied(result.CreatedCount, result.SkippedCount, result.DuplicateFile));
            },
            cancellationToken).ConfigureAwait(false);
    }
}
