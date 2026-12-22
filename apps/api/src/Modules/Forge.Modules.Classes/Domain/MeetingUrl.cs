using System.Globalization;
using System.Text;

namespace Forge.Modules.Classes.Domain;

/// <summary>
/// The part of the WHATWG URL parser (JavaScript <c>new URL()</c>) that classes.ts relies on to validate meeting
/// links: special-scheme authority parsing, host lower-casing / IDNA / percent-decoding, default-port removal, path
/// dot-segment resolution and percent-encoding. <see cref="Parse"/> returns null where <c>new URL()</c> throws.
/// Checked against vectors produced by the real JavaScript (<c>meetingUrls</c> in parity-vectors.json).
/// </summary>
public static class MeetingUrl
{
    public sealed record Parsed(string Protocol, bool HasCredentials, string Hostname, string Href);

    private static readonly Dictionary<string, int?> SpecialSchemes = new(StringComparer.Ordinal)
    {
        ["http"] = 80,
        ["https"] = 443,
        ["ws"] = 80,
        ["wss"] = 443,
        ["ftp"] = 21,
        ["file"] = null,
    };

    private const string ForbiddenDomain = " #%/:<>?@[\\]^|";

    public static Parsed? Parse(string input)
    {
        ArgumentNullException.ThrowIfNull(input);
        var text = StripControls(input);
        var colon = text.IndexOf(':', StringComparison.Ordinal);
        if (colon <= 0 || !IsScheme(text.AsSpan(0, colon)))
        {
            return null;
        }

        var scheme = text[..colon].ToLowerInvariant();
        if (!SpecialSchemes.TryGetValue(scheme, out var defaultPort) || scheme == "file")
        {
            // Non-special and file URLs parse (no relative base is needed); they never pass the HTTPS check.
            return new Parsed(scheme + ":", false, string.Empty, text);
        }

        var rest = text.AsSpan(colon + 1);
        var start = 0;
        while (start < rest.Length && rest[start] is '/' or '\\')
        {
            start++;
        }

        rest = rest[start..];
        var authorityEnd = rest.IndexOfAny("/\\?#");
        var authority = authorityEnd < 0 ? rest : rest[..authorityEnd];
        var tail = authorityEnd < 0 ? ReadOnlySpan<char>.Empty : rest[authorityEnd..];

        var hasCredentials = false;
        var at = authority.LastIndexOf('@');
        if (at >= 0)
        {
            hasCredentials = at > 0 && authority[..at].ToString() != ":";
            authority = authority[(at + 1)..];
        }

        var portSeparator = authority.StartsWith("[") ? authority.IndexOf("]:") + 1 : authority.LastIndexOf(':');
        var hostText = portSeparator > 0 ? authority[..portSeparator].ToString() : authority.ToString();
        var portText = portSeparator > 0 ? authority[(portSeparator + 1)..].ToString() : string.Empty;
        if (hostText.Length == 0 || (portSeparator == 0 && !authority.StartsWith("[")))
        {
            return null;
        }

        var host = ParseHost(hostText);
        if (host is null)
        {
            return null;
        }

        string port = string.Empty;
        if (portText.Length > 0)
        {
            if (!portText.All(char.IsAsciiDigit) || !int.TryParse(portText, NumberStyles.None, CultureInfo.InvariantCulture, out var number) || number > 65535)
            {
                return null;
            }

            port = number == defaultPort ? string.Empty : number.ToString(CultureInfo.InvariantCulture);
        }

        var queryStart = tail.IndexOf('?');
        var fragmentStart = tail.IndexOf('#');
        if (queryStart > fragmentStart && fragmentStart >= 0)
        {
            queryStart = -1;
        }

        var pathEnd = queryStart >= 0 ? queryStart : fragmentStart >= 0 ? fragmentStart : tail.Length;
        var path = Path(tail[..pathEnd].ToString());
        var href = new StringBuilder(scheme).Append("://").Append(host);
        if (port.Length > 0)
        {
            href.Append(':').Append(port);
        }

        href.Append(path);
        if (queryStart >= 0)
        {
            var queryEnd = fragmentStart >= 0 ? fragmentStart : tail.Length;
            href.Append('?').Append(Encode(tail[(queryStart + 1)..queryEnd].ToString(), " \"#<>'"));
        }

        if (fragmentStart >= 0)
        {
            href.Append('#').Append(Encode(tail[(fragmentStart + 1)..].ToString(), " \"<>`"));
        }

        return new Parsed(scheme + ":", hasCredentials, host, href.ToString());
    }

    /// <summary>Removes leading/trailing C0 controls and spaces and every tab and newline.</summary>
    private static string StripControls(string input)
    {
        var trimmed = input.AsSpan().Trim(TrimSet);
        var builder = new StringBuilder(trimmed.Length);
        foreach (var c in trimmed)
        {
            if (c is not ('\t' or '\n' or '\r'))
            {
                builder.Append(c);
            }
        }

        return builder.ToString();
    }

    private static readonly string TrimSet = new([.. Enumerable.Range(0, 0x21).Select(c => (char)c)]);

    private static bool IsScheme(ReadOnlySpan<char> value)
    {
        if (!char.IsAsciiLetter(value[0]))
        {
            return false;
        }

        foreach (var c in value)
        {
            if (!(char.IsAsciiLetterOrDigit(c) || c is '+' or '-' or '.'))
            {
                return false;
            }
        }

        return true;
    }

    private static string? ParseHost(string text)
    {
        if (text.StartsWith('['))
        {
            return text.EndsWith(']') && System.Net.IPAddress.TryParse(text[1..^1], out var v6)
                && v6.AddressFamily == System.Net.Sockets.AddressFamily.InterNetworkV6
                ? text.ToLowerInvariant()
                : null;
        }

        string decoded;
        try
        {
            decoded = Uri.UnescapeDataString(text);
            decoded = new IdnMapping { UseStd3AsciiRules = false }.GetAscii(decoded).ToLowerInvariant();
        }
        catch (ArgumentException)
        {
            return null;
        }

        if (decoded.Length == 0 || decoded.Any(c => c <= 0x20 || c == 0x7F || ForbiddenDomain.Contains(c, StringComparison.Ordinal)))
        {
            return null;
        }

        var labels = decoded.Split('.');
        var last = labels[^1].Length == 0 && labels.Length > 1 ? labels[^2] : labels[^1];
        return last.Length > 0 && (last.All(char.IsAsciiDigit) || last.StartsWith("0x", StringComparison.Ordinal)) ? Ipv4(decoded) : decoded;
    }

    /// <summary>The WHATWG IPv4 parser for hosts whose last label is numeric (decimal, octal or hex parts).</summary>
    private static string? Ipv4(string host)
    {
        var parts = host.Split('.').ToList();
        if (parts[^1].Length == 0 && parts.Count > 1)
        {
            parts.RemoveAt(parts.Count - 1);
        }

        if (parts.Count > 4)
        {
            return null;
        }

        var numbers = new List<long>();
        foreach (var part in parts)
        {
            if (part.Length == 0)
            {
                return null;
            }

            var (digits, radix) = part.StartsWith("0x", StringComparison.OrdinalIgnoreCase) ? (part[2..], 16)
                : part.Length > 1 && part[0] == '0' ? (part[1..], 8) : (part, 10);
            long value = 0;
            foreach (var c in digits)
            {
                var digit = char.IsAsciiDigit(c) ? c - '0' : char.IsAsciiHexDigit(c) ? char.ToLowerInvariant(c) - 'a' + 10 : 99;
                if (digit >= radix || value > uint.MaxValue)
                {
                    return null;
                }

                value = (value * radix) + digit;
            }

            numbers.Add(value);
        }

        if (numbers.Take(numbers.Count - 1).Any(n => n > 255) || numbers[^1] >= Math.Pow(256, 5 - numbers.Count))
        {
            return null;
        }

        var address = numbers[^1];
        for (var i = 0; i < numbers.Count - 1; i++)
        {
            address += numbers[i] * (long)Math.Pow(256, 3 - i);
        }

        return string.Join('.', Enumerable.Range(0, 4).Select(i => ((address >> (8 * (3 - i))) & 0xFF).ToString(CultureInfo.InvariantCulture)));
    }

    /// <summary>Special-scheme path: backslashes are separators, dot segments resolve, the rest is percent-encoded.</summary>
    private static string Path(string raw)
    {
        var segments = new List<string>();
        var parts = raw.Replace('\\', '/').Split('/');
        for (var i = 1; i < parts.Length || i == 1; i++)
        {
            var segment = i < parts.Length ? parts[i] : string.Empty;
            var last = i >= parts.Length - 1;
            if (IsDoubleDot(segment))
            {
                if (segments.Count > 0)
                {
                    segments.RemoveAt(segments.Count - 1);
                }

                if (last)
                {
                    segments.Add(string.Empty);
                }
            }
            else if (IsSingleDot(segment))
            {
                if (last)
                {
                    segments.Add(string.Empty);
                }
            }
            else
            {
                segments.Add(Encode(segment, " \"#<>?`{}"));
            }
        }

        return "/" + string.Join('/', segments);
    }

    private static bool IsSingleDot(string s) => s == "." || s.Equals("%2e", StringComparison.OrdinalIgnoreCase);

    private static bool IsDoubleDot(string s) =>
        s is ".." || s.Equals(".%2e", StringComparison.OrdinalIgnoreCase) || s.Equals("%2e.", StringComparison.OrdinalIgnoreCase)
        || s.Equals("%2e%2e", StringComparison.OrdinalIgnoreCase);

    /// <summary>Percent-encodes C0 controls, DEL-and-above (as UTF-8) and the given ASCII characters.</summary>
    private static string Encode(string value, string set)
    {
        var builder = new StringBuilder(value.Length);
        Span<byte> bytes = stackalloc byte[4];
        foreach (var rune in value.EnumerateRunes())
        {
            if (rune.Value < 0x20 || rune.Value > 0x7E || set.Contains((char)rune.Value, StringComparison.Ordinal))
            {
                var count = rune.EncodeToUtf8(bytes);
                foreach (var b in bytes[..count])
                {
                    builder.Append('%').Append(b.ToString("X2", CultureInfo.InvariantCulture));
                }
            }
            else
            {
                builder.Append((char)rune.Value);
            }
        }

        return builder.ToString();
    }
}
