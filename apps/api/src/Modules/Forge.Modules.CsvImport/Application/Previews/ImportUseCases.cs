using System.Text.RegularExpressions;
using Forge.Application.Abstractions;
using Forge.Modules.CsvImport.Domain;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.CsvImport.Application.Previews;

/// <summary><c>forge.import_country_code(branch, actor)</c>: who may import into the branch, and its default country code.</summary>
public sealed class ImportCountryCode(IImportStore store)
{
    public Task<string?> GetAsync(string branchId, string actorUserId, CancellationToken cancellationToken) =>
        store.CountryCodeAsync(branchId, actorUserId, cancellationToken);
}

/// <summary>
/// <c>forge.create_import_preview(branch, actor, hash, rows)</c>: validates the rows (<see cref="ImportRules"/>) against
/// each other and the branch's members, stores a two-hour preview, and returns the counts and row errors.
/// </summary>
public sealed partial class CreateImportPreview(IUnitOfWork unitOfWork, IImportStore store, IClock clock)
{
    public static readonly Duration Lifetime = Duration.FromHours(2);

    public Task<ImportPreviewResult> ExecuteAsync(string branchId, string actorUserId, string fileHash, IReadOnlyList<ImportRow> rows, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(rows);
        return unitOfWork.InTransactionAsync(
            async ct =>
            {
                if (await store.CountryCodeAsync(branchId, actorUserId, ct).ConfigureAwait(false) is null || fileHash is null || !HashPattern().IsMatch(fileHash))
                {
                    throw new ForgeProblemException(403, ProblemCodes.Forbidden, "You do not have access to this resource.");
                }

                var phones = rows.Where(r => r.Phone is not null).Select(r => r.Phone!).Distinct(StringComparer.Ordinal).ToList();
                var legacy = rows.Where(r => r.LegacyReference is not null).Select(r => r.LegacyReference!).Distinct(StringComparer.Ordinal).ToList();
                var check = ImportRules.Check(
                    rows,
                    await store.PhonesInUseAsync(branchId, phones, ct).ConfigureAwait(false),
                    await store.LegacyReferencesInUseAsync(branchId, legacy, ct).ConfigureAwait(false));

                var now = clock.GetCurrentInstant();
                var preview = new NewImportPreview(
                    ForgeId.New("imp"), branchId, actorUserId, fileHash, rows.Count, check.Valid.Count,
                    ImportJson.Rows(check.Valid), ImportJson.Errors(check.Errors), now, now + Lifetime);
                await store.InsertPreviewAsync(preview, ct).ConfigureAwait(false);
                return new ImportPreviewResult(preview.Id, rows.Count, check.Valid.Count, check.Errors.Count, check.Errors, preview.ExpiresAt);
            },
            cancellationToken);
    }

    [GeneratedRegex("^[a-f0-9]{64}$")]
    private static partial Regex HashPattern();
}

/// <summary>
/// <c>forge.apply_import_preview(branch, preview, expectedCount)</c>: under the file lock, a file applied before is
/// reported as a duplicate; otherwise the valid rows become members (skipping any whose phone or legacy reference is
/// taken by now), numbered from the shared sequence in file order; only created rows take a number (F-17).
/// </summary>
public sealed class ApplyImportPreview(IUnitOfWork unitOfWork, IImportStore store, IClock clock)
{
    public Task<ApplyImportResult> ExecuteAsync(string branchId, string previewId, int expectedCount, CancellationToken cancellationToken) =>
        unitOfWork.InTransactionAsync(
            async ct =>
            {
                var preview = await store.LockPreviewAsync(branchId, previewId, ct).ConfigureAwait(false);
                if (preview is null)
                {
                    return ApplyImportResult.Failed("not_found");
                }

                var now = clock.GetCurrentInstant();
                if (preview.ExpiresAt <= now)
                {
                    return ApplyImportResult.Failed("expired");
                }

                await store.LockFileAsync(branchId, preview.FileHash, ct).ConfigureAwait(false);
                if (preview.Applied || await store.FileAppliedAsync(branchId, preview.FileHash, ct).ConfigureAwait(false))
                {
                    await store.MarkAppliedAsync(previewId, now, keepEarlier: true, ct).ConfigureAwait(false);
                    return new ApplyImportResult(null, null, 0, preview.ValidRowCount, true);
                }

                if (expectedCount != preview.ValidRowCount)
                {
                    return ApplyImportResult.Failed("count_mismatch", preview.ValidRowCount);
                }

                var rows = ImportJson.ReadRows(preview.ParsedRowsJson);
                await store.LockPhonesAsync(branchId, rows.Where(r => r.Phone is not null).Select(r => r.Phone!).Distinct(StringComparer.Ordinal).ToList(), ct).ConfigureAwait(false);
                // F-17: number only the rows that will be created (no member has the phone or legacy reference yet), so
                // skipped rows leave no gaps in member codes. The phone locks above keep this set stable until commit.
                var takenPhones = await store.PhonesInUseAsync(
                    branchId, rows.Where(r => r.Phone is not null).Select(r => r.Phone!).Distinct(StringComparer.Ordinal).ToList(), ct).ConfigureAwait(false);
                var takenLegacy = await store.LegacyReferencesInUseAsync(
                    branchId, rows.Where(r => r.LegacyReference is not null).Select(r => r.LegacyReference!).Distinct(StringComparer.Ordinal).ToList(), ct).ConfigureAwait(false);
                var fresh = rows
                    .Where(r => !(r.Phone is not null && takenPhones.Contains(r.Phone)) && !(r.LegacyReference is not null && takenLegacy.Contains(r.LegacyReference)))
                    .ToList();
                var created = 0;
                if (fresh.Count > 0)
                {
                    var last = await store.ReserveMemberNumbersAsync(branchId, fresh.Count, ct).ConfigureAwait(false);
                    var members = fresh
                        .Select((r, i) => new NewImportedMember(
                            ForgeId.New("mem"), ImportRules.MemberCode(last - fresh.Count + i + 1), r.FirstName, r.LastName, r.Phone, r.Email, r.Notes, r.LegacyReference))
                        .ToList();
                    created = await store.InsertMembersAsync(branchId, members, now, ct).ConfigureAwait(false);
                }

                await store.MarkAppliedAsync(previewId, now, keepEarlier: false, ct).ConfigureAwait(false);
                return new ApplyImportResult(null, null, created, preview.ValidRowCount - created, false);
            },
            cancellationToken);
}
