using System.Diagnostics.CodeAnalysis;
using System.Text.Json;
using Forge.SharedKernel.Problems;
using PhoneNumbers;

namespace Forge.Application.Common;

/// <summary>
/// <c>normalizePhone()</c> from features/members.ts: an optional phone (at most 80 characters) parsed against the
/// branch's default calling code and returned in E.164, or 422 "Phone number is not valid.". The BFF uses
/// libphonenumber-js with full metadata; this uses Google's libphonenumber. The pre-checks below reproduce what
/// libphonenumber-js rejects that Google's parser would accept (text around the number, vanity letters). Parity is
/// pinned by the <c>phones</c> vectors generated from the TypeScript function.
/// </summary>
public static class PhoneInput
{
    private const string NotValid = "Phone number is not valid.";

    private static readonly PhoneNumberUtil Util = PhoneNumberUtil.GetInstance();

    /// <summary>Calling codes shared by several regions, mapped the way members.ts does before falling back.</summary>
    private static readonly Dictionary<string, string> CallingRegions = new(StringComparer.Ordinal)
    {
        ["1"] = "US",
        ["7"] = "RU",
        ["44"] = "GB",
        ["61"] = "AU",
    };

    /// <summary>Normalizes <paramref name="value"/>; null when it is absent or empty.</summary>
    public static string? Normalize(JsonElement? value, string defaultCountryCode)
    {
        ArgumentNullException.ThrowIfNull(defaultCountryCode);
        var text = Input.Optional(value, "phone", 80);
        if (string.IsNullOrEmpty(text))
        {
            return null;
        }

        return TryNormalize(text, defaultCountryCode, out var e164) ? e164 : throw Problem.Invalid(NotValid);
    }

    /// <summary>
    /// The CSV import's check (forge-csv-preview): E.164 when <paramref name="text"/> is a valid number of at most 80
    /// characters, parsed like <c>parsePhoneNumberFromString(text, { defaultCountry, extract: false })</c>.
    /// </summary>
    public static bool TryNormalize(string text, string defaultCountryCode, [NotNullWhen(true)] out string? e164)
    {
        ArgumentNullException.ThrowIfNull(text);
        ArgumentNullException.ThrowIfNull(defaultCountryCode);
        e164 = null;
        var callCode = defaultCountryCode.StartsWith('+') ? defaultCountryCode[1..] : defaultCountryCode;
        if (text.Length > 80 || !IsPlainNumber(text))
        {
            return false;
        }

        try
        {
            var parsed = Util.Parse(text, RegionFor(callCode));
            if (!Util.IsValidNumber(parsed))
            {
                return false;
            }

            e164 = Util.Format(parsed, PhoneNumberFormat.E164);
            return true;
        }
        catch (NumberParseException)
        {
            return false;
        }
    }

    /// <summary>
    /// The default region: the fixed map, else the first region (alphabetical, as <c>getCountries()</c>) for the
    /// calling code, else India.
    /// </summary>
    private static string RegionFor(string callCode)
    {
        if (CallingRegions.TryGetValue(callCode, out var mapped))
        {
            return mapped;
        }

        return int.TryParse(callCode, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var code)
            ? Util.GetRegionCodesForCountryCode(code).Where(r => r != "001").Order(StringComparer.Ordinal).FirstOrDefault() ?? "IN"
            : "IN";
    }

    /// <summary>
    /// libphonenumber-js with <c>extract: false</c> only accepts a number on its own: an optional leading plus, then
    /// digits and the usual punctuation, optionally followed by an extension.
    /// </summary>
    private static bool IsPlainNumber(string text)
    {
        var extension = ExtensionStart(text);
        var number = extension < 0 ? text : text[..extension];
        var start = number.StartsWith('+') ? 1 : 0;
        for (var i = start; i < number.Length; i++)
        {
            var c = number[i];
            if (!(char.IsAsciiDigit(c) || c is ' ' or '-' or '.' or '(' or ')' or '/' or ' '))
            {
                return false;
            }
        }

        return number.Any(char.IsAsciiDigit);
    }

    private static int ExtensionStart(string text)
    {
        foreach (var marker in new[] { " ext. ", " ext ", " x ", " #", ";ext=" })
        {
            var index = text.IndexOf(marker, StringComparison.OrdinalIgnoreCase);
            if (index > 0)
            {
                return index;
            }
        }

        return -1;
    }
}
