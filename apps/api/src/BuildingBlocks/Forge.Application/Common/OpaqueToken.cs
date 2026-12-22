using System.Buffers.Text;
using System.Security.Cryptography;
using System.Text;

namespace Forge.Application.Common;

/// <summary>
/// Bearer tokens handed to a browser once and stored only as a hash (<c>token()</c> / <c>hash()</c> in
/// platform/crypto.ts): 32 random bytes as base64url, and the SHA-256 hex of the raw value.
/// </summary>
public static class OpaqueToken
{
    public static string New() => Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(32));

    public static string Hash(string raw)
    {
        ArgumentNullException.ThrowIfNull(raw);
        return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(raw)));
    }
}
