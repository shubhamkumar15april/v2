using System.Globalization;
using System.Net;
using System.Net.Sockets;
using System.Text.RegularExpressions;
using Forge.SharedKernel.Problems;

namespace Forge.Infrastructure.Outbound;

/// <summary>
/// SSRF guard for outbound HTTP to user-configured hosts (port of platform/outbound-security.ts). Blocks metadata
/// and internal names, loopback, private, link-local, CGNAT, test and multicast ranges (including integer, hex and
/// octal IPv4 spellings and IPv4-mapped IPv6), and only lets RFC 1918 or <c>.local</c> LAN hosts through when the
/// connector explicitly allows its private LAN gateway. <see cref="OutboundHttp"/> repeats the address check at
/// connect time, so DNS rebinding between the check and the request cannot reach an internal address.
/// </summary>
public static partial class OutboundGuard
{
    private static readonly (uint Low, uint High)[] ReservedV4 =
    [
        (0x00000000, 0x00ffffff), // 0.0.0.0/8
        (0x0a000000, 0x0affffff), // 10.0.0.0/8
        (0x64400000, 0x647fffff), // 100.64.0.0/10
        (0x7f000000, 0x7fffffff), // 127.0.0.0/8
        (0xa9fe0000, 0xa9feffff), // 169.254.0.0/16
        (0xac100000, 0xac1fffff), // 172.16.0.0/12
        (0xc0000000, 0xc00000ff), // 192.0.0.0/24
        (0xc0000200, 0xc00002ff), // 192.0.2.0/24
        (0xc0586300, 0xc05863ff), // 192.88.99.0/24
        (0xc0a80000, 0xc0a8ffff), // 192.168.0.0/16
        (0xc6120000, 0xc613ffff), // 198.18.0.0/15
        (0xc6336400, 0xc63364ff), // 198.51.100.0/24
        (0xcb007100, 0xcb0071ff), // 203.0.113.0/24
        (0xe0000000, 0xffffffff), // 224.0.0.0/4 and 240.0.0.0/4
    ];

    private static readonly (uint Low, uint High)[] LanV4 =
    [
        (0x0a000000, 0x0affffff),
        (0xac100000, 0xac1fffff),
        (0xc0a80000, 0xc0a8ffff),
    ];

    private static readonly HashSet<string> WeakSecrets = new(StringComparer.Ordinal)
    {
        "t!mew@tch#123@", "changeme", "password", "secret", "123456", "1234567890123456", "default", "testsecret",
    };

    /// <summary><c>isNonPublicIp()</c>.</summary>
    public static bool IsNonPublicIp(string rawHost)
    {
        ArgumentNullException.ThrowIfNull(rawHost);
        var host = NormalizeHost(rawHost);
        if (AllDigits().IsMatch(host) || HexNumber().IsMatch(host) || OctalOctet().IsMatch(host))
        {
            return true;
        }

        if (ParseStrictIpv4(host) is { } v4)
        {
            return InRanges(v4, ReservedV4);
        }

        if (MappedIpv4(host) is { } mapped)
        {
            return ParseStrictIpv4(mapped) is not { } mv4 || InRanges(mv4, ReservedV4);
        }

        if (host.Contains(':', StringComparison.Ordinal))
        {
            // Anything with a colon that is not a valid IPv6 address is refused rather than guessed at.
            return !IPAddress.TryParse(host, out var v6) || v6.AddressFamily != AddressFamily.InterNetworkV6 || IsNonPublicIpv6(v6.GetAddressBytes());
        }

        return false;
    }

    /// <summary>
    /// IPv6 ranges that are not plain public unicast: ::/80 (unspecified, loopback, IPv4-compatible), IPv4-mapped
    /// (::ffff:0:0/96), NAT64 (64:ff9b::/96, 64:ff9b:1::/48) and 6to4 (2002::/16) with an embedded reserved IPv4,
    /// discard (100::/64), IETF protocol assignments incl. Teredo (2001::/23), documentation (2001:db8::/32, 3fff::/20),
    /// unique local (fc00::/7), link-local and site-local (fe80::/10, fec0::/10) and multicast (ff00::/8).
    /// </summary>
    internal static bool IsNonPublicIpv6(byte[] b)
    {
        ArgumentNullException.ThrowIfNull(b);
        if (b.Length != 16)
        {
            return true;
        }

        if (b.AsSpan(0, 10).IndexOfAnyExcept((byte)0) < 0)
        {
            if (b[10] == 0xff && b[11] == 0xff)
            {
                return InRanges(Embedded(b, 12), ReservedV4);
            }

            return true;
        }

        if (b[0] == 0x00 && b[1] == 0x64 && b[2] == 0xff && b[3] == 0x9b)
        {
            return b.AsSpan(4, 8).IndexOfAnyExcept((byte)0) >= 0 || InRanges(Embedded(b, 12), ReservedV4);
        }

        if (b[0] == 0x20 && b[1] == 0x02)
        {
            return InRanges(Embedded(b, 2), ReservedV4);
        }

        return (b[0] == 0x01 && b[1] == 0x00 && b.AsSpan(2, 6).IndexOfAnyExcept((byte)0) < 0)
            || (b[0] == 0x20 && b[1] == 0x01 && b[2] == 0x00 && b[3] < 0x02)
            || (b[0] == 0x20 && b[1] == 0x01 && b[2] == 0x0d && b[3] == 0xb8)
            || (b[0] == 0x3f && b[1] == 0xff && b[2] < 0x10)
            || (b[0] & 0xfe) == 0xfc
            || (b[0] == 0xfe && (b[1] & 0x80) == 0x80)
            || b[0] == 0xff;
    }

    private static uint Embedded(byte[] b, int offset) =>
        ((uint)b[offset] << 24) | ((uint)b[offset + 1] << 16) | ((uint)b[offset + 2] << 8) | b[offset + 3];

    /// <summary><c>isPermittedPrivateLanAddress()</c>: RFC 1918 IPv4 or an mDNS <c>.local</c> name.</summary>
    public static bool IsPermittedPrivateLan(string rawHost)
    {
        ArgumentNullException.ThrowIfNull(rawHost);
        var host = NormalizeHost(rawHost);
        if (host.EndsWith(".local", StringComparison.Ordinal))
        {
            return true;
        }

        return ParseStrictIpv4(host) is { } v4 && InRanges(v4, LanV4);
    }

    /// <summary>Metadata and internal names (<c>isDangerousHostname()</c>).</summary>
    public static bool IsDangerousHostname(string rawHost, bool includeLocaltest = true)
    {
        ArgumentNullException.ThrowIfNull(rawHost);
        var host = NormalizeHost(rawHost);
        return host is "metadata.google.internal" or "metadata"
            || host.EndsWith(".internal", StringComparison.Ordinal)
            || host.EndsWith(".arpa", StringComparison.Ordinal)
            || host.EndsWith(".nip.io", StringComparison.Ordinal)
            || host.EndsWith(".sslip.io", StringComparison.Ordinal)
            || (includeLocaltest && host.EndsWith(".localtest.me", StringComparison.Ordinal));
    }

    /// <summary>
    /// <c>assertSafeOutboundTarget()</c>: checks the host, then resolves it (1.5 s budget) and rejects any address
    /// outside what the connector allows. Resolution failures are left to the request itself, like the BFF.
    /// </summary>
    public static async Task<Uri> AssertSafeTargetAsync(Uri url, bool allowPrivateLan, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(url);
        var host = NormalizeHost(url.Host);
        if (IsDangerousHostname(host))
        {
            throw Problem.Invalid("Blocked internal or metadata destination host.");
        }

        if (IsNonPublicIp(host))
        {
            if (!allowPrivateLan || !IsPermittedPrivateLan(host))
            {
                throw Problem.Invalid("Blocked private, loopback, or reserved IP destination.");
            }

            return url;
        }

        if (!allowPrivateLan && (host == "localhost" || host.EndsWith(".localhost", StringComparison.Ordinal) || host.EndsWith(".local", StringComparison.Ordinal)))
        {
            throw Problem.Invalid("Localhost and mDNS hosts require HTTPS public gateways or explicit private LAN configuration.");
        }

        IPAddress[] addresses;
        using (var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken))
        {
            timeout.CancelAfter(TimeSpan.FromMilliseconds(1500));
            try
            {
                addresses = await Dns.GetHostAddressesAsync(host, timeout.Token).ConfigureAwait(false);
            }
            catch (Exception ex) when (ex is SocketException or OperationCanceledException && !cancellationToken.IsCancellationRequested)
            {
                return url;
            }
        }

        if (addresses.Any(address => !IsAllowedAddress(address, allowPrivateLan)))
        {
            throw new ForgeProblemException(422, "ssrf-blocked", "Outbound target resolved to a blocked internal IP address.");
        }

        return url;
    }

    /// <summary>The connect-time rule: a resolved address is allowed when public, or a permitted LAN address with the override.</summary>
    public static bool IsAllowedAddress(IPAddress address, bool allowPrivateLan)
    {
        ArgumentNullException.ThrowIfNull(address);
        if (address.IsIPv4MappedToIPv6)
        {
            address = address.MapToIPv4();
        }

        var text = address.ToString();
        return !IsNonPublicIp(text) || (allowPrivateLan && IsPermittedPrivateLan(text));
    }

    /// <summary><c>assertStrongConnectorSecret()</c>: trimmed, long enough, no control characters, not a known sample.</summary>
    public static string AssertStrongSecret(string secretValue, int minLength, string label = "API secret")
    {
        ArgumentNullException.ThrowIfNull(secretValue);
        var trimmed = secretValue.Trim();
        if (trimmed.Length < minLength)
        {
            throw Problem.Invalid($"{label} must be at least {minLength} characters long.");
        }

        if (trimmed.IndexOfAny(['\r', '\n', '\0']) >= 0)
        {
            throw Problem.Invalid($"{label} contains illegal control characters.");
        }

        if (WeakSecrets.Contains(trimmed.ToLowerInvariant()) || trimmed.All(c => c == trimmed[0]) && trimmed.Length > 1)
        {
            throw Problem.Invalid($"Rejecting weak or documentation-sample {label}. Generate a unique secret.");
        }

        return trimmed;
    }

    /// <summary><c>redactUpstreamMessage()</c>: one line, bearer tokens and API keys masked, at most 200 characters.</summary>
    public static string Redact(string raw, IEnumerable<string>? secretsToMask = null)
    {
        ArgumentNullException.ThrowIfNull(raw);
        var cleaned = ControlRuns().Replace(raw, " ").Trim();
        cleaned = BearerToken().Replace(cleaned, "$1[REDACTED]");
        cleaned = ApiKeyHeader().Replace(cleaned, "$1[REDACTED]");
        foreach (var secret in secretsToMask ?? [])
        {
            if (!string.IsNullOrEmpty(secret) && secret.Length >= 6)
            {
                cleaned = cleaned.Replace(secret, "[REDACTED]", StringComparison.Ordinal);
            }
        }

        return cleaned.Length > 200 ? cleaned[..200] : cleaned;
    }

    internal static string NormalizeHost(string hostname)
    {
        var host = hostname.StartsWith('[') ? hostname[1..] : hostname;
        host = host.EndsWith(']') ? host[..^1] : host;
        var zone = host.IndexOf('%', StringComparison.Ordinal);
        return (zone >= 0 ? host[..zone] : host).ToLowerInvariant();
    }

    private static bool InRanges(uint value, (uint Low, uint High)[] ranges) =>
        ranges.Any(range => value >= range.Low && value <= range.High);

    private static uint? ParseStrictIpv4(string host)
    {
        var parts = host.Split('.');
        if (parts.Length != 4)
        {
            return null;
        }

        uint value = 0;
        foreach (var part in parts)
        {
            if (!StrictOctet().IsMatch(part) || !uint.TryParse(part, NumberStyles.None, CultureInfo.InvariantCulture, out var n) || n > 255)
            {
                return null;
            }

            value = (value << 8) | n;
        }

        return value;
    }

    private static string? MappedIpv4(string ipv6)
    {
        if (!ipv6.StartsWith("::ffff:", StringComparison.Ordinal))
        {
            return null;
        }

        var tail = ipv6[7..];
        if (tail.Contains('.', StringComparison.Ordinal))
        {
            return tail;
        }

        var hextets = tail.Split(':');
        if (hextets.Length == 2 && Hextet().IsMatch(hextets[0]) && Hextet().IsMatch(hextets[1]))
        {
            var hi = int.Parse(hextets[0], NumberStyles.HexNumber, CultureInfo.InvariantCulture);
            var lo = int.Parse(hextets[1], NumberStyles.HexNumber, CultureInfo.InvariantCulture);
            return string.Create(CultureInfo.InvariantCulture, $"{(hi >> 8) & 0xff}.{hi & 0xff}.{(lo >> 8) & 0xff}.{lo & 0xff}");
        }

        return null;
    }

    [GeneratedRegex("^[0-9]+$")]
    private static partial Regex AllDigits();

    [GeneratedRegex("^0x[0-9a-f]+$", RegexOptions.IgnoreCase)]
    private static partial Regex HexNumber();

    [GeneratedRegex("^0[0-7]+\\.")]
    private static partial Regex OctalOctet();

    [GeneratedRegex("^(0|[1-9][0-9]{0,2})$")]
    private static partial Regex StrictOctet();

    [GeneratedRegex("^[0-9a-f]{1,4}$")]
    private static partial Regex Hextet();

    [GeneratedRegex("[\\r\\n\\0]+")]
    private static partial Regex ControlRuns();

    [GeneratedRegex("(Bearer\\s+)[A-Za-z0-9._~+/=-]+", RegexOptions.IgnoreCase)]
    private static partial Regex BearerToken();

    [GeneratedRegex("(X-Api-Key[:=]\\s*)[^\\s,;]+", RegexOptions.IgnoreCase)]
    private static partial Regex ApiKeyHeader();
}
