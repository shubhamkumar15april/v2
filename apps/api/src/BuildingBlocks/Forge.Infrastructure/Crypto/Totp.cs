using System.Buffers.Binary;
using System.Globalization;
using System.Security.Cryptography;
using NodaTime;

namespace Forge.Infrastructure.Crypto;

/// <summary>
/// RFC 6238 TOTP exactly as <c>checkTotp()</c> (identity/mfa.ts) computes it: SHA-1, 6 digits, 30-second steps, one
/// step of drift either way, constant-time comparison. Returns the matched step for replay detection.
/// </summary>
public static class Totp
{
    private const string Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

    public static long? Match(string base32Secret, string? input, Instant now)
    {
        ArgumentNullException.ThrowIfNull(base32Secret);
        var code = (input ?? string.Empty).Trim();
        var key = DecodeBase32(base32Secret);
        var step = (long)Math.Floor(now.ToUnixTimeMilliseconds() / 30_000d);
        foreach (var offset in new long[] { -1, 0, 1 })
        {
            var candidate = step + offset;
            if (AppSecret.SafeEquals(Code(key, candidate), code))
            {
                return candidate;
            }
        }

        return null;
    }

    public static string Code(byte[] key, long step)
    {
        Span<byte> message = stackalloc byte[8];
        BinaryPrimitives.WriteInt64BigEndian(message, step);
#pragma warning disable CA5350 // RFC 6238 authenticator apps use HMAC-SHA1; this is not a hash-strength choice.
        var mac = HMACSHA1.HashData(key, message);
#pragma warning restore CA5350
        var offset = mac[^1] & 15;
        var value = (BinaryPrimitives.ReadUInt32BigEndian(mac.AsSpan(offset, 4)) & 0x7fff_ffff) % 1_000_000;
        return value.ToString("D6", CultureInfo.InvariantCulture);
    }

    /// <summary>Unpadded RFC 4648 base32; trailing bits that do not fill a byte are dropped, like the TypeScript.</summary>
    public static byte[] DecodeBase32(string value)
    {
        ArgumentNullException.ThrowIfNull(value);
        var bytes = new List<byte>(value.Length * 5 / 8);
        int buffer = 0, bits = 0;
        foreach (var character in value)
        {
            var index = Alphabet.IndexOf(character, StringComparison.Ordinal);
            if (index < 0)
            {
                throw new CryptographicException("Invalid base32 secret.");
            }

            buffer = (buffer << 5) | index;
            bits += 5;
            if (bits >= 8)
            {
                bits -= 8;
                bytes.Add((byte)((buffer >> bits) & 0xff));
            }
        }

        return [.. bytes];
    }
}
