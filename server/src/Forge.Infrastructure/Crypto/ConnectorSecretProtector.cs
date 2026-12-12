using System.Security.Cryptography;
using System.Text;

namespace Forge.Infrastructure.Crypto;

/// <summary>
/// AES-256-GCM protection of connector credentials (TimeWatch iDMS and provider connectors).
/// Byte-compatible with <c>encryptApiKey</c>/<c>decryptApiKey</c> in platform/biometric-idms.ts:
/// <c>frg_bio1.{iv}.{tag}.{ciphertext}</c> (no AAD) or <c>frg_bio2.…</c> (with AAD), all base64url.
/// The key is HMAC-SHA256(app secret, "forge:m5:biometric-idms-key:v1").
/// </summary>
public sealed class ConnectorSecretProtector
{
    private const string NoAadPrefix = "frg_bio1";
    private const string AadPrefix = "frg_bio2";
    private const int NonceSize = 12;
    private const int TagSize = 16;
    private readonly byte[] _key;

    public ConnectorSecretProtector(AppSecret appSecret)
    {
        ArgumentNullException.ThrowIfNull(appSecret);
        _key = HMACSHA256.HashData(appSecret.Key, "forge:m5:biometric-idms-key:v1"u8);
    }

    public string Protect(string plaintext, string? aad = null)
    {
        ArgumentNullException.ThrowIfNull(plaintext);
        var nonce = RandomNumberGenerator.GetBytes(NonceSize);
        var data = Encoding.UTF8.GetBytes(plaintext);
        var cipher = new byte[data.Length];
        var tag = new byte[TagSize];
        using (var aes = new AesGcm(_key, TagSize))
        {
            aes.Encrypt(nonce, data, cipher, tag, string.IsNullOrEmpty(aad) ? null : Encoding.UTF8.GetBytes(aad));
        }

        var prefix = string.IsNullOrEmpty(aad) ? NoAadPrefix : AadPrefix;
        return $"{prefix}.{Base64Url.Encode(nonce)}.{Base64Url.Encode(tag)}.{Base64Url.Encode(cipher)}";
    }

    public string Unprotect(string ciphertext, string? aad = null)
    {
        ArgumentNullException.ThrowIfNull(ciphertext);
        var parts = ciphertext.Split('.');
        if (parts.Length != 4 || (parts[0] != NoAadPrefix && parts[0] != AadPrefix)
            || parts[1].Length == 0 || parts[2].Length == 0 || parts[3].Length == 0)
        {
            throw new CryptographicException("Invalid encrypted biometric connector credential.");
        }

        if (parts[0] == AadPrefix && string.IsNullOrEmpty(aad))
        {
            throw new CryptographicException("Biometric credential context is required for decryption.");
        }

        var nonce = Base64Url.Decode(parts[1]);
        var tag = Base64Url.Decode(parts[2]);
        var cipher = Base64Url.Decode(parts[3]);
        var plain = new byte[cipher.Length];
        using var aes = new AesGcm(_key, tag.Length);
        // frg_bio1 never binds AAD even if a context is supplied (matches the TypeScript implementation).
        aes.Decrypt(nonce, cipher, tag, plain, parts[0] == AadPrefix ? Encoding.UTF8.GetBytes(aad!) : null);
        return Encoding.UTF8.GetString(plain);
    }

    /// <summary>Display mask (<c>maskApiKey()</c>): <c>••••</c> + last four characters.</summary>
    public static string Mask(string plaintext)
    {
        ArgumentNullException.ThrowIfNull(plaintext);
        var trimmed = plaintext.Trim();
        return trimmed.Length <= 4 ? "••••" : $"••••{trimmed[^4..]}";
    }
}
