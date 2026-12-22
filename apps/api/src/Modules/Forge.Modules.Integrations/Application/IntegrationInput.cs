using System.Globalization;
using System.Text.Json;
using Forge.Application.Common;

namespace Forge.Modules.Integrations.Application;

/// <summary>JavaScript coercions the BFF applies to untyped webhook and query values.</summary>
internal static class IntegrationInput
{
    public static JsonElement Element(string value) => JsonSerializer.SerializeToElement(value);

    /// <summary><c>optional(context.query.get(key), key, limit)</c>.</summary>
    public static string? OptionalQuery(string? value, string field, int limit) =>
        value is null ? null : Input.Optional(Element(value), field, limit);

    /// <summary><c>a ?? b</c> over parsed JSON values.</summary>
    public static JsonElement? Coalesce(JsonElement? first, JsonElement? second) => Input.IsNullish(first) ? second : first;

    /// <summary>JavaScript <c>Number(value)</c> for parsed JSON (NaN for objects and unparsable strings).</summary>
    public static double JsNumber(JsonElement value) => value.ValueKind switch
    {
        JsonValueKind.Number => value.GetDouble(),
        JsonValueKind.True => 1,
        JsonValueKind.False => 0,
        JsonValueKind.String => Input.JsTrim(value.GetString()!) is { Length: 0 }
            ? 0
            : double.TryParse(Input.JsTrim(value.GetString()!), NumberStyles.Float, CultureInfo.InvariantCulture, out var parsed) ? parsed : double.NaN,
        _ => double.NaN,
    };

    /// <summary>JavaScript <c>String(value)</c> for parsed JSON scalars.</summary>
    public static string JsString(JsonElement value) => value.ValueKind switch
    {
        JsonValueKind.String => value.GetString()!,
        JsonValueKind.True => "true",
        JsonValueKind.False => "false",
        JsonValueKind.Null => "null",
        JsonValueKind.Array => string.Join(',', value.EnumerateArray().Select(item => item.ValueKind is JsonValueKind.Null ? string.Empty : JsString(item))),
        JsonValueKind.Object => "[object Object]",
        _ => value.GetRawText(),
    };

    public static bool IsSafePositiveInteger(double value) =>
        double.IsFinite(value) && Math.Floor(value) == value && Math.Abs(value) <= Input.MaxSafeInteger && value > 0;
}
