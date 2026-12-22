using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Infrastructure.Options;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Forge.Infrastructure.Crypto;

/// <summary>
/// Port of apps/web/src/server/platform/health-crypto.ts. <c>measures</c> holds
/// <c>{"frg_hd1":"&lt;keyId&gt;.&lt;base64url(nonce[12] | tag[16] | ciphertext)&gt;"}</c>; the AES-256-GCM plaintext is
/// <c>{"m":&lt;measures json text&gt;,"n":&lt;notes|null&gt;}</c> and the AAD is <c>forge-health:branch:member:assessment</c>.
/// Key <c>app</c> is HKDF-SHA256(FORGE_APP_SECRET, info "forge-health-data-v1"); others come from FORGE_HEALTH_KEYS.
/// </summary>
public sealed partial class HealthDataProtector(AppSecret appSecret, IOptions<ForgeOptions> options, ILogger<HealthDataProtector> logger) : IHealthData
{
    public const string EnvelopeField = "frg_hd1";
    private const string AppKeyId = "app";
    private static readonly byte[] AppKeyInfo = Encoding.UTF8.GetBytes("forge-health-data-v1");
    private static readonly JsonSerializerOptions PlaintextJson = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    public string Seal(HealthPayload payload, HealthRecordKey record)
    {
        ArgumentNullException.ThrowIfNull(payload);
        ArgumentNullException.ThrowIfNull(record);
        var keyId = options.Value.Health.KeyId;
        if (string.IsNullOrEmpty(keyId))
        {
            keyId = AppKeyId;
        }

        if (!IsValidKeyId(keyId))
        {
            throw new InvalidOperationException("Invalid FORGE_HEALTH_KEY_ID");
        }

        var nonce = RandomNumberGenerator.GetBytes(12);
        var plain = Encoding.UTF8.GetBytes(
            JsonSerializer.Serialize(new Dictionary<string, string?> { ["m"] = payload.MeasuresJson, ["n"] = payload.Notes }, PlaintextJson));
        var cipher = new byte[plain.Length];
        var tag = new byte[16];
        using (var aes = new AesGcm(KeyFor(keyId), 16))
        {
            aes.Encrypt(nonce, plain, cipher, tag, Aad(record));
        }

        var value = $"{keyId}.{Base64Url.Encode([.. nonce, .. tag, .. cipher])}";
        return JsonSerializer.Serialize(new Dictionary<string, string> { [EnvelopeField] = value });
    }

    public HealthPayload Open(string measuresText, string? notes, HealthRecordKey record)
    {
        ArgumentNullException.ThrowIfNull(measuresText);
        ArgumentNullException.ThrowIfNull(record);
        string? value;
        try
        {
            using var document = JsonDocument.Parse(measuresText);
            var root = document.RootElement;
            value = root.ValueKind == JsonValueKind.Object && root.EnumerateObject().Count() == 1
                && root.TryGetProperty(EnvelopeField, out var field) && field.ValueKind == JsonValueKind.String
                    ? field.GetString()
                    : null;
        }
        catch (JsonException)
        {
            return new HealthPayload(measuresText, notes);
        }

        if (value is null)
        {
            return new HealthPayload(measuresText, notes);
        }

        try
        {
            return Decrypt(value, record);
        }
        catch (Exception ex) when (ex is CryptographicException or FormatException or JsonException or InvalidOperationException)
        {
            // A legacy plaintext row may look like an envelope; never fail the whole list for one row.
            LogUndecryptable(logger, record.AssessmentId);
            return new HealthPayload(measuresText, notes);
        }
    }

    private HealthPayload Decrypt(string value, HealthRecordKey record)
    {
        var dot = value.IndexOf('.', StringComparison.Ordinal);
        var keyId = dot < 0 ? string.Empty : value[..dot];
        if (dot < 1 || !IsValidKeyId(keyId))
        {
            throw new FormatException("Malformed health-data envelope");
        }

        var bytes = Base64Url.Decode(value[(dot + 1)..]);
        if (bytes.Length < 28)
        {
            throw new FormatException("Malformed health-data envelope");
        }

        var plain = new byte[bytes.Length - 28];
        using (var aes = new AesGcm(KeyFor(keyId), 16))
        {
            aes.Decrypt(bytes.AsSpan(0, 12), bytes.AsSpan(28), bytes.AsSpan(12, 16), plain, Aad(record));
        }

        using var data = JsonDocument.Parse(plain);
        var root = data.RootElement;
        if (root.ValueKind != JsonValueKind.Object
            || !root.TryGetProperty("m", out var m) || m.ValueKind != JsonValueKind.String
            || !root.TryGetProperty("n", out var n) || n.ValueKind is not (JsonValueKind.String or JsonValueKind.Null))
        {
            throw new FormatException("Malformed health-data payload");
        }

        return new HealthPayload(m.GetString()!, n.ValueKind == JsonValueKind.Null ? null : n.GetString());
    }

    private byte[] KeyFor(string keyId)
    {
        if (keyId == AppKeyId)
        {
            return HKDF.DeriveKey(HashAlgorithmName.SHA256, appSecret.Key.ToArray(), 32, [], AppKeyInfo);
        }

        if (options.Value.Health.Keys.TryGetValue(keyId, out var raw) && Base64Url.TryDecode(raw, out var key) && key.Length == 32)
        {
            return key;
        }

        throw new InvalidOperationException("Forge health-data key is not available");
    }

    private static byte[] Aad(HealthRecordKey record) =>
        Encoding.UTF8.GetBytes($"forge-health:{record.BranchId}:{record.MemberId}:{record.AssessmentId}");

    private static bool IsValidKeyId(string keyId) =>
        keyId.Length is >= 1 and <= 32 && keyId.All(c => char.IsAsciiLetterOrDigit(c) || c is '_' or '-');

    [LoggerMessage(Level = LogLevel.Error, Message = "Forge health-data envelope could not be decrypted (assessment {AssessmentId})")]
    private static partial void LogUndecryptable(ILogger logger, string assessmentId);
}
