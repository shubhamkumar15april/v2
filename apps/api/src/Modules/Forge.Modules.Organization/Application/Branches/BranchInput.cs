using System.Text.Json;
using System.Text.RegularExpressions;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Organization.Application.Branches;

/// <summary>
/// <c>branchInput()</c> (admin.ts): each field falls back to the current branch when absent or null; same order and
/// messages. Time zones are matched case-insensitively against the IANA database and stored in canonical form.
/// </summary>
public static partial class BranchInput
{
    public static BranchValues Read(JsonElement body, BranchInfo fallback)
    {
        ArgumentNullException.ThrowIfNull(fallback);
        var name = Field(body, "name") is { } n ? Input.RequiredString(n, "name", 200) : fallback.Name;
        var timeZone = Field(body, "timeZone") is { } z ? Input.RequiredString(z, "timeZone", 100) : fallback.TimeZone;
        timeZone = CanonicalZone(timeZone) ?? throw Problem.Invalid("Unknown IANA time zone.");
        var currency = Field(body, "currency") is { } c ? Input.RequiredString(c, "currency", 3).ToUpperInvariant() : fallback.Currency;
        if (!CurrencyPattern().IsMatch(currency))
        {
            throw Problem.Invalid("Currency must be a 3-letter ISO code.");
        }

        var countryCode = Field(body, "defaultCountryCode") is { } d
            ? Input.RequiredString(d, "defaultCountryCode", 8)
            : fallback.DefaultCountryCode;
        if (!CountryCodePattern().IsMatch(countryCode))
        {
            throw Problem.Invalid("Invalid default country code.");
        }

        var month = Field(body, "financialYearStartMonth") is { } m
            ? (int)Input.WholeNumber(m, "financialYearStartMonth", 1, 12)
            : fallback.FinancialYearStartMonth;
        return new BranchValues(name, timeZone, currency, countryCode, month);
    }

    private static JsonElement? Field(JsonElement body, string property) =>
        Input.Get(body, property) is { } value && !Input.IsNullish(value) ? value : null;

    private static string? CanonicalZone(string name) =>
        DateTimeZoneProviders.Tzdb.Ids.FirstOrDefault(id => string.Equals(id, name, StringComparison.OrdinalIgnoreCase));

    [GeneratedRegex("^[A-Z]{3}$")]
    private static partial Regex CurrencyPattern();

    [GeneratedRegex(@"^\+?[0-9]{1,4}\z")]
    private static partial Regex CountryCodePattern();
}
