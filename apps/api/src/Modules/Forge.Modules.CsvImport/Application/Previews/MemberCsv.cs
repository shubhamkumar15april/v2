using System.Text;
using System.Text.RegularExpressions;
using Forge.Application.Common;
using Forge.Modules.CsvImport.Domain;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.CsvImport.Application.Previews;

/// <summary>
/// <c>parsedRows()</c> from the retired forge-csv-preview edge function: decodes strict UTF-8, reads the header
/// (needs first_name and last_name, case-insensitive) and checks each row with the same messages. Row numbers count the
/// header as row 1 and skip blank lines, as before.
/// </summary>
public static partial class MemberCsv
{
    public const int MaxBytes = 5 * 1024 * 1024;

    private static readonly UTF8Encoding StrictUtf8 = new(encoderShouldEmitUTF8Identifier: false, throwOnInvalidBytes: true);

    public static IReadOnlyList<ImportRow> Rows(byte[] data, string countryCode)
    {
        ArgumentNullException.ThrowIfNull(data);
        IReadOnlyList<string[]> records;
        try
        {
            // TextDecoder drops one byte-order mark and csv-parse's bom option another.
            var text = StrictUtf8.GetString(data);
            records = CsvRecords.Parse(text.StartsWith('﻿') ? text[1..] : text);
        }
        catch (Exception error) when (error is DecoderFallbackException or FormatException)
        {
            throw Malformed("Malformed CSV content.");
        }

        if (records.Count == 0)
        {
            throw Malformed("CSV requires first_name and last_name columns.");
        }

        var header = records[0].Select(name => Input.JsTrim(name).ToLowerInvariant()).ToList();
        if (!header.Contains("first_name") || !header.Contains("last_name"))
        {
            throw Malformed("CSV requires first_name and last_name columns.");
        }

        var index = new Dictionary<string, int>(StringComparer.Ordinal);
        for (var position = 0; position < header.Count; position++)
        {
            index[header[position]] = position;
        }

        return records.Skip(1).Select((record, position) => Row(record, position + 2, index, countryCode)).ToList();
    }

    private static ImportRow Row(string[] record, int rowNumber, Dictionary<string, int> index, string countryCode)
    {
        string? Get(string name)
        {
            if (!index.TryGetValue(name, out var position) || position >= record.Length)
            {
                return null;
            }

            var value = Input.JsTrim(record[position]);
            return value.Length == 0 ? null : value;
        }

        var firstName = Get("first_name");
        var lastName = Get("last_name");
        var rawPhone = Get("phone");
        var email = Get("email");
        var notes = Get("notes");
        var legacyReference = Get("legacy_reference");
        var issues = new List<string>();
        string? phone = null;
        if (firstName is null || lastName is null || firstName.Length > 120 || lastName.Length > 120)
        {
            issues.Add("Provide first_name and last_name up to 120 characters each.");
        }

        if (rawPhone is not null)
        {
            if (PhoneInput.TryNormalize(rawPhone, countryCode, out var e164))
            {
                phone = e164;
            }
            else
            {
                issues.Add("Invalid phone.");
            }
        }
        else
        {
            issues.Add("Provide a mobile number.");
        }

        if (email is null)
        {
            issues.Add("Provide an email.");
        }
        else if (email.Length > 320 || !EmailPattern().IsMatch(email))
        {
            issues.Add("Invalid email.");
        }

        if (notes is { Length: > 2000 })
        {
            issues.Add("Notes exceed 2000 characters.");
        }

        if (legacyReference is { Length: > 120 })
        {
            issues.Add("legacy_reference exceeds 120 characters.");
        }

        if (new[] { firstName, lastName, email, notes, legacyReference }.Any(value => value?.Contains('\0', StringComparison.Ordinal) == true))
        {
            return new ImportRow(rowNumber, null, null, null, null, null, null, "Unsupported null character.");
        }

        return new ImportRow(rowNumber, firstName, lastName, phone, email, notes, legacyReference, string.Join(' ', issues));
    }

    private static ForgeProblemException Malformed(string detail) => Problem.Invalid(detail);

    /// <summary>The edge function's <c>/^[^@\s]+@[^@\s]+\.[^@\s]+$/</c> (JavaScript's \s includes U+FEFF).</summary>
    [GeneratedRegex(@"^[^@\s﻿]+@[^@\s﻿]+\.[^@\s﻿]+\z")]
    private static partial Regex EmailPattern();
}
