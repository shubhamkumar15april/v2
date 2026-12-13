using System.Security.Cryptography;
using System.Text;
using Forge.Infrastructure.Options;
using Microsoft.Extensions.Options;

namespace Forge.Infrastructure.Crypto;

/// <summary>
/// Versioned AES-256-GCM envelope for TOTP secrets. Byte-compatible with <c>protectMfa</c>/<c>checkTotp</c> in
/// identity/mfa.ts: <c>{keyId}.{base64url(nonce[12] | tag[16] | ciphertext)}</c> with AAD <c>forge-mfa:{userId}</c>.
/// Legacy envelopes without a key id are decrypted with the <c>app</c> key.
/// </summary>
public sealed class MfaSecretProtector
{
    private const string AppKeyId = "app";
    private readonly AppSecret _appSecret;
    private readonly MfaOptions _options;

    public MfaSecretProtector(AppSecret appSecret, IOptions<ForgeOptions> options)
    {
        ArgumentNullException.ThrowIfNull(options);
        _appSecret = appSecret;
        _options = options.Value.Mfa;
    }

    public string Protect(string secret, string userId)
    {
        var keyId = string.IsNullOrWhiteSpace(_options.KeyId) ? AppKeyId : _options.KeyId;
        if (!IsValidKeyId(keyId))
        {
            throw new InvalidOperationException("Invalid FORGE_MFA_KEY_ID");
        }

        var nonce = RandomNumberGenerator.GetBytes(12);
        var data = Encoding.ASCII.GetBytes(secret);
        var cipher = new byte[data.Length];
        var tag = new byte[16];
        using (var aes = new AesGcm(KeyFor(keyId), 16))
        {
            aes.Encrypt(nonce, data, cipher, tag, Aad(userId));
        }

        return $"{keyId}.{Base64Url.Encode([.. nonce, .. tag, .. cipher])}";
    }

    public string Unprotect(string envelope, string userId)
    {
        ArgumentNullException.ThrowIfNull(envelope);
        var separator = envelope.IndexOf('.', StringComparison.Ordinal);
        var keyId = separator >= 0 ? envelope[..separator] : AppKeyId;
        var payload = separator >= 0 ? envelope[(separator + 1)..] : envelope;
        var bytes = Base64Url.Decode(payload);
        if (bytes.Length < 28)
        {
            throw new CryptographicException("Invalid MFA envelope.");
        }

        var plain = new byte[bytes.Length - 28];
        using var aes = new AesGcm(KeyFor(keyId.Length == 0 ? AppKeyId : keyId), 16);
        aes.Decrypt(bytes.AsSpan(0, 12), bytes.AsSpan(28), bytes.AsSpan(12, 16), plain, Aad(userId));
        return Encoding.ASCII.GetString(plain);
    }

    private byte[] KeyFor(string keyId)
    {
        if (keyId == AppKeyId)
        {
            return _appSecret.Key.ToArray();
        }

        if (_options.Keys.TryGetValue(keyId, out var raw) && Base64Url.TryDecode(raw, out var key) && key.Length == 32)
        {
            return key;
        }

        throw new InvalidOperationException("Forge MFA key is not available");
    }

    private static byte[] Aad(string userId) => Encoding.UTF8.GetBytes($"forge-mfa:{userId}");

    private static bool IsValidKeyId(string keyId) =>
        keyId.Length is >= 1 and <= 32 && keyId.All(c => char.IsAsciiLetterOrDigit(c) || c is '_' or '-');
}
