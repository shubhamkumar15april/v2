using System.Security.Cryptography;
using System.Text;
using Forge.Infrastructure.Options;
using Microsoft.Extensions.Options;

namespace Forge.Infrastructure.Crypto;

/// <summary>
/// Primitives keyed by <c>FORGE_APP_SECRET</c>. Byte-compatible port of platform/crypto.ts
/// (<c>secret</c>, <c>signature</c>, <c>hash</c>, <c>token</c>, <c>safeEqual</c>).
/// </summary>
public sealed class AppSecret
{
    private readonly byte[] _key;

    public AppSecret(IOptions<ForgeOptions> options)
        : this(options.Value.AppSecret)
    {
    }

    public AppSecret(string base64UrlSecret)
    {
        if (!Base64Url.TryDecode(base64UrlSecret, out var key) || key.Length != 32)
        {
            throw new InvalidOperationException("FORGE_APP_SECRET must contain 32 base64url-encoded random bytes");
        }

        _key = key;
    }

    /// <summary>Raw 32-byte key (used for key derivation by connector and MFA protectors).</summary>
    internal ReadOnlySpan<byte> Key => _key;

    /// <summary>HMAC-SHA256(secret, value) as base64url (<c>signature()</c>).</summary>
    public string Sign(string value) => Base64Url.Encode(HMACSHA256.HashData(_key, Encoding.UTF8.GetBytes(value)));

    /// <summary>SHA-256 hex (lowercase) of a UTF-8 string (<c>hash()</c>).</summary>
    public static string Hash(string raw) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(raw)));

    /// <summary>32 random bytes as base64url (43 characters) (<c>token()</c>).</summary>
    public static string NewToken() => Base64Url.Encode(RandomNumberGenerator.GetBytes(32));

    /// <summary>
    /// Constant-time comparison of UTF-8 strings (<c>safeEqual()</c>): unequal lengths compare false.
    /// </summary>
    public static bool SafeEquals(string? left, string? right)
    {
        if (left is null || right is null)
        {
            return false;
        }

        var a = Encoding.UTF8.GetBytes(left);
        var b = Encoding.UTF8.GetBytes(right);
        return a.Length == b.Length && CryptographicOperations.FixedTimeEquals(a, b);
    }
}
