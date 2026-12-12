using System.Globalization;
using System.Text;
using System.Text.Json;

namespace Forge.Application.Common;

/// <summary>
/// Reads JSON strings the way JavaScript <c>JSON.parse</c> does. System.Text.Json rejects escaped lone surrogates
/// (for example <c>"\udc00"</c>); JavaScript accepts them, so the BFF does too. Falling back to decoding the raw token
/// keeps such requests on the same validation path instead of failing with a 500.
/// </summary>
public static class JsonStrings
{
    public static string Read(JsonElement element)
    {
        if (element.ValueKind != JsonValueKind.String)
        {
            throw new InvalidOperationException($"Expected a JSON string but found {element.ValueKind}.");
        }

        try
        {
            return element.GetString()!;
        }
        catch (InvalidOperationException)
        {
            return DecodeRaw(element.GetRawText());
        }
    }

    private static string DecodeRaw(string raw)
    {
        var builder = new StringBuilder(raw.Length);
        for (var i = 1; i < raw.Length - 1; i++)
        {
            var c = raw[i];
            if (c != '\\')
            {
                builder.Append(c);
                continue;
            }

            var escape = raw[++i];
            switch (escape)
            {
                case 'b': builder.Append('\b'); break;
                case 'f': builder.Append('\f'); break;
                case 'n': builder.Append('\n'); break;
                case 'r': builder.Append('\r'); break;
                case 't': builder.Append('\t'); break;
                case 'u':
                    builder.Append((char)int.Parse(raw.AsSpan(i + 1, 4), NumberStyles.HexNumber, CultureInfo.InvariantCulture));
                    i += 4;
                    break;
                default: builder.Append(escape); break;
            }
        }

        return builder.ToString();
    }
}
