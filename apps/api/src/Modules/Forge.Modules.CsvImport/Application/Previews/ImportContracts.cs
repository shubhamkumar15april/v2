using System.Text.Json;
using System.Text.Json.Serialization;
using Forge.Modules.CsvImport.Domain;
using NodaTime;

namespace Forge.Modules.CsvImport.Application.Previews;

public sealed record ImportPreviewResult(string PreviewId, int TotalRows, int ValidRowCount, int ErrorCount, IReadOnlyList<ImportRowError> Errors, Instant ExpiresAt);

/// <summary>Outcome of applying a preview: a <see cref="Failure"/> (<c>not_found</c>, <c>expired</c>, <c>count_mismatch</c>) or counts.</summary>
public sealed record ApplyImportResult(string? Failure, int? Expected, int CreatedCount, int SkippedCount, bool DuplicateFile)
{
    public static ApplyImportResult Failed(string failure, int? expected = null) => new(failure, expected, 0, 0, false);
}

public sealed record NewImportPreview(string Id, string BranchId, string CreatedBy, string FileHash, int TotalRows, int ValidRowCount, string ParsedRowsJson, string ErrorsJson, Instant CreatedAt, Instant ExpiresAt);

public sealed record StoredImportPreview(string FileHash, Instant ExpiresAt, bool Applied, int ValidRowCount, string ParsedRowsJson);

public sealed record NewImportedMember(string Id, string MemberCode, string? FirstName, string? LastName, string? Phone, string? Email, string? Notes, string? LegacyReference);

public interface IImportStore
{
    /// <summary>The branch's default country code when the actor is an active, settled Owner or Manager of it; otherwise null.</summary>
    Task<string?> CountryCodeAsync(string branchId, string actorUserId, CancellationToken cancellationToken);

    Task<IReadOnlySet<string>> PhonesInUseAsync(string branchId, IReadOnlyCollection<string> phones, CancellationToken cancellationToken);

    Task<IReadOnlySet<string>> LegacyReferencesInUseAsync(string branchId, IReadOnlyCollection<string> legacyReferences, CancellationToken cancellationToken);

    Task InsertPreviewAsync(NewImportPreview preview, CancellationToken cancellationToken);

    Task<StoredImportPreview?> LockPreviewAsync(string branchId, string previewId, CancellationToken cancellationToken);

    Task LockFileAsync(string branchId, string fileHash, CancellationToken cancellationToken);

    Task<bool> FileAppliedAsync(string branchId, string fileHash, CancellationToken cancellationToken);

    /// <summary>Sets <c>applied_at</c>; when <paramref name="keepEarlier"/>, an existing value is kept.</summary>
    Task MarkAppliedAsync(string previewId, Instant now, bool keepEarlier, CancellationToken cancellationToken);

    Task LockPhonesAsync(string branchId, IReadOnlyCollection<string> phones, CancellationToken cancellationToken);

    /// <summary>Reserves <paramref name="count"/> member numbers; returns the last one.</summary>
    Task<long> ReserveMemberNumbersAsync(string branchId, int count, CancellationToken cancellationToken);

    /// <summary>Inserts members whose phone and legacy reference are unused in the branch; returns how many were created.</summary>
    Task<int> InsertMembersAsync(string branchId, IReadOnlyList<NewImportedMember> members, Instant now, CancellationToken cancellationToken);
}

/// <summary>JSON shapes stored in <c>import_previews.parsed_rows</c> and <c>errors</c>.</summary>
public static class ImportJson
{
    private static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web) { DefaultIgnoreCondition = JsonIgnoreCondition.Never };

    public static string Rows(IEnumerable<ImportRow> rows) =>
        JsonSerializer.Serialize(rows.Select(r => new StoredRow(r.RowNumber, r.FirstName, r.LastName, r.Phone, r.Email, r.Notes, r.LegacyReference)), Options);

    public static string Errors(IEnumerable<ImportRowError> errors) => JsonSerializer.Serialize(errors, Options);

    public static IReadOnlyList<StoredRow> ReadRows(string json) => JsonSerializer.Deserialize<List<StoredRow>>(json, Options) ?? [];

    public sealed record StoredRow(int RowNumber, string? FirstName, string? LastName, string? Phone, string? Email, string? Notes, string? LegacyReference);
}
