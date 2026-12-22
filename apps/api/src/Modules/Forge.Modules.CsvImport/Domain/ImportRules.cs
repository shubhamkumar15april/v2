using System.Globalization;

namespace Forge.Modules.CsvImport.Domain;

/// <summary>A parsed CSV row as the edge function sends it (<c>reason</c> is its own parse error, if any).</summary>
public sealed record ImportRow(int RowNumber, string? FirstName, string? LastName, string? Phone, string? Email, string? Notes, string? LegacyReference, string? Reason = null);

public sealed record ImportRowError(int RowNumber, string Reason);

public sealed record ImportCheck(IReadOnlyList<ImportRow> Valid, IReadOnlyList<ImportRowError> Errors);

/// <summary>
/// Row validation of <c>forge.create_import_preview</c>: a row is rejected with its own reason, and/or
/// "Duplicate phone." when an earlier row (by row number) or an existing member has the same phone, and/or
/// "Duplicate legacy_reference." for the same legacy reference ignoring case. Reasons are joined with a space.
/// </summary>
public static class ImportRules
{
    public const string DuplicatePhone = "Duplicate phone.";
    public const string DuplicateLegacyReference = "Duplicate legacy_reference.";

    /// <param name="rows">Rows in any order; results are ordered by row number.</param>
    /// <param name="phonesInUse">Phones from <paramref name="rows"/> that already belong to a member of the branch.</param>
    /// <param name="legacyReferencesInUse">Legacy references from <paramref name="rows"/> already used in the branch (as given in the rows).</param>
    public static ImportCheck Check(IReadOnlyList<ImportRow> rows, IReadOnlySet<string> phonesInUse, IReadOnlySet<string> legacyReferencesInUse)
    {
        ArgumentNullException.ThrowIfNull(rows);
        ArgumentNullException.ThrowIfNull(phonesInUse);
        ArgumentNullException.ThrowIfNull(legacyReferencesInUse);
        var ordered = rows.Select((row, index) => (row, index)).OrderBy(x => x.row.RowNumber).ThenBy(x => x.index).Select(x => x.row).ToList();
        var seenPhones = new HashSet<string>(StringComparer.Ordinal);
        var seenLegacy = new HashSet<string>(StringComparer.Ordinal);
        var valid = new List<ImportRow>();
        var errors = new List<ImportRowError>();
        foreach (var row in ordered)
        {
            var reasons = new List<string>();
            if (!string.IsNullOrEmpty(row.Reason))
            {
                reasons.Add(row.Reason);
            }

            if (row.Phone is not null && (!seenPhones.Add(row.Phone) || phonesInUse.Contains(row.Phone)))
            {
                reasons.Add(DuplicatePhone);
            }

            if (row.LegacyReference is not null
                && (!seenLegacy.Add(row.LegacyReference.ToLowerInvariant()) || legacyReferencesInUse.Contains(row.LegacyReference)))
            {
                reasons.Add(DuplicateLegacyReference);
            }

            if (reasons.Count == 0)
            {
                valid.Add(row with { Reason = null });
            }
            else
            {
                errors.Add(new ImportRowError(row.RowNumber, string.Join(' ', reasons)));
            }
        }

        return new ImportCheck(valid, errors);
    }

    /// <summary><c>'M-'||lpad(n::text, greatest(6, length(n::text)), '0')</c>.</summary>
    public static string MemberCode(long number) => "M-" + number.ToString(CultureInfo.InvariantCulture).PadLeft(6, '0');
}
