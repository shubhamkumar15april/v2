using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Forge.SharedKernel.Problems;

namespace Forge.Application.Common;

/// <summary>
/// Field readers with the exact semantics and messages of api/input.ts. They operate on parsed JSON
/// (<see cref="JsonElement"/>) because the BFF validates JavaScript runtime types (<c>typeof</c>), ignores
/// unknown properties, and trims strings; typed model binding would change both behavior and messages.
/// </summary>
public static partial class Input
{
    /// <summary><c>object()</c>: the value must be a JSON object.</summary>
    public static JsonElement RequireObject(JsonElement value)
    {
        if (value.ValueKind != JsonValueKind.Object)
        {
            throw Problem.Invalid("Expected a JSON object.");
        }

        return value;
    }

    /// <summary>Reads a property; a missing property behaves like JavaScript <c>undefined</c>.</summary>
    public static JsonElement? Get(JsonElement data, string property) =>
        data.ValueKind == JsonValueKind.Object && data.TryGetProperty(property, out var value) ? value : null;

    /// <summary>JavaScript <c>value == null</c>: the property is missing or JSON null.</summary>
    public static bool IsNullish(JsonElement? value) =>
        value is null || value.Value.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined;

    /// <summary>JavaScript truthiness of a parsed JSON value (false for null, false, 0 and "").</summary>
    public static bool IsTruthy(JsonElement? value) => value?.ValueKind switch
    {
        null or JsonValueKind.Null or JsonValueKind.Undefined or JsonValueKind.False => false,
        JsonValueKind.Number => value.Value.GetDouble() != 0,
        JsonValueKind.String => JsonStrings.Read(value.Value).Length > 0,
        _ => true,
    };

    /// <summary><c>string(value, field, limit)</c>: required, trimmed, non-empty, at most <paramref name="limit"/> chars, no NUL.</summary>
    public static string RequiredString(JsonElement? value, string field, int limit = 200)
    {
        if (value is not { ValueKind: JsonValueKind.String } element)
        {
            throw Problem.Invalid($"{field} is required and must be at most {limit} characters.");
        }

        var raw = JsonStrings.Read(element);
        var trimmed = JsTrim(raw);
        if (trimmed.Length == 0 || trimmed.Length > limit || raw.Contains('\0', StringComparison.Ordinal))
        {
            throw Problem.Invalid($"{field} is required and must be at most {limit} characters.");
        }

        return trimmed;
    }

    /// <summary><c>optional()</c>: null/undefined/"" → null, otherwise <see cref="RequiredString"/>.</summary>
    public static string? Optional(JsonElement? value, string field, int limit = 200) =>
        value is null || value.Value.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined
            || (value.Value.ValueKind == JsonValueKind.String && JsonStrings.Read(value.Value).Length == 0)
            ? null
            : RequiredString(value, field, limit);

    /// <summary><c>identifier()</c>: string matching <c>^[a-zA-Z0-9_-]{2,64}$</c>.</summary>
    public static string Identifier(JsonElement? value, string field, int max = 64)
    {
        var raw = RequiredString(value, field, max);
        if (!IdentifierPattern().IsMatch(raw))
        {
            throw Problem.Invalid($"Invalid {field} identifier format.");
        }

        return raw;
    }

    /// <summary><c>integer()</c>: a JSON number that is a safe integer within bounds.</summary>
    public static long WholeNumber(JsonElement? value, string field, long min = 0, long max = MaxSafeInteger)
    {
        if (value is not { ValueKind: JsonValueKind.Number } element || !element.TryGetDouble(out var number)
            || !IsSafeInteger(number) || number < min || number > max)
        {
            throw Problem.Invalid(
                $"{field} must be a whole number between {min.ToString(CultureInfo.InvariantCulture)} and {max.ToString(CultureInfo.InvariantCulture)}.");
        }

        return (long)number;
    }

    /// <summary><c>choice()</c>: one of the allowed string values.</summary>
    public static string Choice(JsonElement? value, string field, IReadOnlyCollection<string> values)
    {
        ArgumentNullException.ThrowIfNull(values);
        if (value is not { ValueKind: JsonValueKind.String } element || !values.Contains(JsonStrings.Read(element)))
        {
            throw Problem.Invalid($"Invalid {field}.");
        }

        return JsonStrings.Read(element);
    }

    /// <summary><c>day()</c>: a real calendar date in <c>YYYY-MM-DD</c> form.</summary>
    public static string Day(JsonElement? value, string field)
    {
        var date = RequiredString(value, field, 10);
        if (!DayPattern().IsMatch(date)
            || !DateOnly.TryParseExact(date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _))
        {
            throw Problem.Invalid($"Invalid {field}. Use YYYY-MM-DD.");
        }

        return date;
    }

    /// <summary><c>instant()</c>: ISO timestamp with an explicit zone; returned in <c>toISOString()</c> form.</summary>
    public static string Instant(JsonElement? value, string field)
    {
        var raw = RequiredString(value, field, 45);
        if (!InstantPattern().IsMatch(raw)
            || !DateTimeOffset.TryParse(raw, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal, out var parsed))
        {
            throw Problem.Invalid($"Invalid {field}.");
        }

        return parsed.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
    }

    /// <summary>A <c>YYYY-MM-DD</c> query parameter: empty or absent → null, otherwise validated like <see cref="Day"/>.</summary>
    public static string? QueryDay(string? value, string key) =>
        string.IsNullOrEmpty(value) ? null : Day(JsonSerializer.SerializeToElement(value), key);

    /// <summary><c>queryKeys()</c>: rejects unknown query parameters with 400.</summary>
    public static void QueryKeys(IEnumerable<string> present, IReadOnlyCollection<string> allowed)
    {
        ArgumentNullException.ThrowIfNull(present);
        ArgumentNullException.ThrowIfNull(allowed);
        foreach (var key in present)
        {
            if (!allowed.Contains(key))
            {
                throw new ForgeProblemException(400, ProblemCodes.ValidationError, $"Unknown query parameter: {key}");
            }
        }
    }

    /// <summary><c>limit()</c>: page size from <c>?limit=</c> (1–3 digits within bounds).</summary>
    public static int Limit(string? input, int fallback = 25, int max = 100)
    {
        var hardMax = Math.Max(1, max);
        if (string.IsNullOrWhiteSpace(input))
        {
            return Math.Min(fallback, hardMax);
        }

        if (!LimitPattern().IsMatch(input) || int.Parse(input, CultureInfo.InvariantCulture) is var n && (n < 1 || n > hardMax))
        {
            throw new ForgeProblemException(400, ProblemCodes.ValidationError, $"limit must be between 1 and {hardMax}.");
        }

        return n;
    }

    /// <summary><c>jsonObjectString()</c>: a string containing a JSON object under 32 KB.</summary>
    public static string JsonObjectString(JsonElement? value, string field)
    {
        if (value is not { ValueKind: JsonValueKind.String } element || JsonStrings.Read(element) is not { Length: > 0 } raw
            || Encoding.UTF8.GetByteCount(raw) > 32768)
        {
            throw Problem.Invalid($"{field} must be JSON under 32 KB.");
        }

        try
        {
            using var document = JsonDocument.Parse(raw);
            if (document.RootElement.ValueKind != JsonValueKind.Object || !JsonSafety.IsSafe(document.RootElement))
            {
                throw new FormatException();
            }
        }
        catch (Exception ex) when (ex is JsonException or FormatException)
        {
            throw Problem.Invalid($"{field} must be a valid JSON object.");
        }

        return raw;
    }

    public const long MaxSafeInteger = 9007199254740991;

    private static bool IsSafeInteger(double value) =>
        double.IsFinite(value) && Math.Floor(value) == value && Math.Abs(value) <= MaxSafeInteger;

    /// <summary>JavaScript <c>String.prototype.trim()</c> (Unicode whitespace and line terminators).</summary>
    public static string JsTrim(string value) => value.Trim(JsWhitespace);

    private static readonly char[] JsWhitespace =
    [
        '\u0009', '\u000A', '\u000B', '\u000C', '\u000D', '\u0020', '\u00A0', '\u1680', '\u2000', '\u2001', '\u2002',
        '\u2003', '\u2004', '\u2005', '\u2006', '\u2007', '\u2008', '\u2009', '\u200A', '\u2028', '\u2029', '\u202F',
        '\u205F', '\u3000', '\uFEFF',
    ];

    [GeneratedRegex("^[a-zA-Z0-9_-]{2,64}$", RegexOptions.CultureInvariant)]
    private static partial Regex IdentifierPattern();

    [GeneratedRegex("^\\d{4}-\\d{2}-\\d{2}$", RegexOptions.CultureInvariant)]
    private static partial Regex DayPattern();

    [GeneratedRegex("T.*(?:Z|[+-]\\d\\d:\\d\\d)$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex InstantPattern();

    [GeneratedRegex("^\\d{1,3}$", RegexOptions.CultureInvariant)]
    private static partial Regex LimitPattern();
}
