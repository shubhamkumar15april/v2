using System.Globalization;
using System.Text;
using System.Text.Json;

namespace Forge.Infrastructure.Json;

/// <summary>
/// Reproduces JavaScript <c>JSON.stringify</c> output for parsed JSON values, plus the key-sorted
/// <c>canonical()</c> form used by services/idempotency.ts. Needed so request fingerprints are identical
/// whichever backend (TypeScript or .NET) handled the first attempt.
/// </summary>
public static class JsCompatibleJson
{
    /// <summary><c>canonical(input)</c>: objects with keys sorted by UTF-16 code units, no whitespace.</summary>
    public static string Canonical(JsonElement element)
    {
        var builder = new StringBuilder();
        WriteCanonical(builder, element);
        return builder.ToString();
    }

    /// <summary>JavaScript <c>JSON.stringify(string)</c>.</summary>
    public static string Quote(string value)
    {
        ArgumentNullException.ThrowIfNull(value);
        var builder = new StringBuilder(value.Length + 2);
        WriteString(builder, value);
        return builder.ToString();
    }

    /// <summary>JavaScript <c>Number.prototype.toString()</c> for a finite double.</summary>
    public static string FormatNumber(double value)
    {
        if (double.IsNaN(value) || double.IsInfinity(value))
        {
            return "null";
        }

        if (value == 0)
        {
            return "0";
        }

        var negative = value < 0;
        // .NET "R" yields the shortest round-trippable digits, the same digit selection ECMAScript uses.
        var shortest = Math.Abs(value).ToString("R", CultureInfo.InvariantCulture);
        var (digits, pointPosition) = Decompose(shortest);
        var k = digits.Length;
        var n = pointPosition;
        string body;
        if (k <= n && n <= 21)
        {
            body = digits + new string('0', n - k);
        }
        else if (0 < n && n <= 21)
        {
            body = digits[..n] + "." + digits[n..];
        }
        else if (-6 < n && n <= 0)
        {
            body = "0." + new string('0', -n) + digits;
        }
        else
        {
            var exponent = n - 1;
            var sign = exponent >= 0 ? "+" : "-";
            body = k == 1
                ? $"{digits}e{sign}{Math.Abs(exponent).ToString(CultureInfo.InvariantCulture)}"
                : $"{digits[0]}.{digits[1..]}e{sign}{Math.Abs(exponent).ToString(CultureInfo.InvariantCulture)}";
        }

        return negative ? "-" + body : body;
    }

    private static void WriteCanonical(StringBuilder builder, JsonElement element)
    {
        switch (element.ValueKind)
        {
            case JsonValueKind.Array:
                builder.Append('[');
                var first = true;
                foreach (var item in element.EnumerateArray())
                {
                    if (!first)
                    {
                        builder.Append(',');
                    }

                    WriteCanonical(builder, item);
                    first = false;
                }

                builder.Append(']');
                break;
            case JsonValueKind.Object:
                // JSON.parse keeps the last duplicate key; mirror that before sorting.
                var properties = new Dictionary<string, JsonElement>(StringComparer.Ordinal);
                foreach (var property in element.EnumerateObject())
                {
                    properties[property.Name] = property.Value;
                }

                builder.Append('{');
                var firstKey = true;
                foreach (var key in properties.Keys.Order(StringComparer.Ordinal))
                {
                    if (!firstKey)
                    {
                        builder.Append(',');
                    }

                    WriteString(builder, key);
                    builder.Append(':');
                    WriteCanonical(builder, properties[key]);
                    firstKey = false;
                }

                builder.Append('}');
                break;
            case JsonValueKind.String:
                WriteString(builder, Forge.Application.Common.JsonStrings.Read(element));
                break;
            case JsonValueKind.Number:
                builder.Append(FormatNumber(element.GetDouble()));
                break;
            case JsonValueKind.True:
                builder.Append("true");
                break;
            case JsonValueKind.False:
                builder.Append("false");
                break;
            case JsonValueKind.Null:
                builder.Append("null");
                break;
            default:
                throw new InvalidOperationException($"Unsupported JSON value kind {element.ValueKind}.");
        }
    }

    private static void WriteString(StringBuilder builder, string value)
    {
        builder.Append('"');
        for (var i = 0; i < value.Length; i++)
        {
            var c = value[i];
            switch (c)
            {
                case '"': builder.Append("\\\""); break;
                case '\\': builder.Append("\\\\"); break;
                case '\b': builder.Append("\\b"); break;
                case '\f': builder.Append("\\f"); break;
                case '\n': builder.Append("\\n"); break;
                case '\r': builder.Append("\\r"); break;
                case '\t': builder.Append("\\t"); break;
                default:
                    if (c < 0x20)
                    {
                        AppendUnicodeEscape(builder, c);
                    }
                    else if (char.IsHighSurrogate(c))
                    {
                        if (i + 1 < value.Length && char.IsLowSurrogate(value[i + 1]))
                        {
                            builder.Append(c).Append(value[i + 1]);
                            i++;
                        }
                        else
                        {
                            AppendUnicodeEscape(builder, c);
                        }
                    }
                    else if (char.IsLowSurrogate(c))
                    {
                        AppendUnicodeEscape(builder, c);
                    }
                    else
                    {
                        builder.Append(c);
                    }

                    break;
            }
        }

        builder.Append('"');
    }

    private static void AppendUnicodeEscape(StringBuilder builder, char c) =>
        builder.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));

    /// <summary>Splits a round-trip number string into significant digits and decimal point position.</summary>
    private static (string Digits, int PointPosition) Decompose(string text)
    {
        var exponent = 0;
        var eIndex = text.IndexOfAny(['E', 'e']);
        var mantissa = text;
        if (eIndex >= 0)
        {
            exponent = int.Parse(text[(eIndex + 1)..], NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture);
            mantissa = text[..eIndex];
        }

        var dot = mantissa.IndexOf('.', StringComparison.Ordinal);
        var integerPart = dot >= 0 ? mantissa[..dot] : mantissa;
        var fractionPart = dot >= 0 ? mantissa[(dot + 1)..] : string.Empty;
        var allDigits = integerPart + fractionPart;
        var point = integerPart.Length + exponent;
        var leadingZeros = 0;
        while (leadingZeros < allDigits.Length - 1 && allDigits[leadingZeros] == '0')
        {
            leadingZeros++;
        }

        allDigits = allDigits[leadingZeros..];
        point -= leadingZeros;
        allDigits = allDigits.TrimEnd('0');
        if (allDigits.Length == 0)
        {
            return ("0", 1);
        }

        return (allDigits, point);
    }
}
