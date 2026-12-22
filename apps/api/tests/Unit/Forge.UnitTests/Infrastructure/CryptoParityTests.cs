using System.Security.Cryptography;
using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Infrastructure.Crypto;
using Microsoft.Extensions.Logging.Abstractions;

namespace Forge.UnitTests.Infrastructure;

/// <summary>Byte-compatibility with platform/crypto.ts, biometric-idms.ts, identity/mfa.ts and platform/health-crypto.ts.</summary>
public sealed class CryptoParityTests
{
    [Fact]
    public void Signature_matches_typescript()
    {
        var secret = TestOptions.Secret();
        foreach (var vector in ParityVectors.Get("signature").EnumerateArray())
        {
            secret.Sign(vector.GetProperty("input").GetString()!).Should().Be(vector.GetProperty("output").GetString());
        }
    }

    [Fact]
    public void Hash_matches_typescript()
    {
        foreach (var vector in ParityVectors.Get("hash").EnumerateArray())
        {
            AppSecret.Hash(vector.GetProperty("input").GetString()!).Should().Be(vector.GetProperty("output").GetString());
        }
    }

    [Fact]
    public void Tokens_are_43_char_base64url()
    {
        var token = AppSecret.NewToken();
        token.Should().MatchRegex("^[A-Za-z0-9_-]{43}$");
        AppSecret.NewToken().Should().NotBe(token);
    }

    [Fact]
    public void SafeEquals_handles_length_and_null()
    {
        AppSecret.SafeEquals("abc", "abc").Should().BeTrue();
        AppSecret.SafeEquals("abc", "abd").Should().BeFalse();
        AppSecret.SafeEquals("abc", "abcd").Should().BeFalse();
        AppSecret.SafeEquals(null, "abc").Should().BeFalse();
    }

    [Theory]
    [InlineData("")]
    [InlineData("too-short")]
    [InlineData("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")]
    public void Invalid_app_secret_is_rejected(string value) =>
        FluentActions.Invoking(() => new AppSecret(value)).Should().Throw<InvalidOperationException>();

    [Fact]
    public void Connector_secrets_encrypted_by_typescript_decrypt()
    {
        var protector = new ConnectorSecretProtector(TestOptions.Secret());
        foreach (var vector in ParityVectors.Get("connector").EnumerateArray())
        {
            var aad = vector.GetProperty("aad").ValueKind == System.Text.Json.JsonValueKind.Null ? null : vector.GetProperty("aad").GetString();
            protector.Unprotect(vector.GetProperty("ciphertext").GetString()!, aad).Should().Be(vector.GetProperty("plaintext").GetString());
        }
    }

    [Fact]
    public void Connector_secret_round_trips_and_binds_context()
    {
        var protector = new ConnectorSecretProtector(TestOptions.Secret());
        var withAad = protector.Protect("key-1", "br_1:conn");
        withAad.Should().StartWith("frg_bio2.");
        protector.Unprotect(withAad, "br_1:conn").Should().Be("key-1");
        FluentActions.Invoking(() => protector.Unprotect(withAad, "br_2:conn")).Should().Throw<CryptographicException>();
        FluentActions.Invoking(() => protector.Unprotect(withAad)).Should().Throw<CryptographicException>()
            .WithMessage("Biometric credential context is required for decryption.");
        protector.Protect("key-2").Should().StartWith("frg_bio1.");
    }

    [Fact]
    public void Tampered_connector_secret_fails()
    {
        var protector = new ConnectorSecretProtector(TestOptions.Secret());
        var parts = protector.Protect("key-1").Split('.');
        parts[3] = Base64Url.Encode(Base64Url.Decode(parts[3]).Select(b => (byte)(b ^ 0xFF)).ToArray());
        FluentActions.Invoking(() => protector.Unprotect(string.Join('.', parts))).Should().Throw<CryptographicException>();
        FluentActions.Invoking(() => protector.Unprotect("frg_bio9.a.b.c")).Should().Throw<CryptographicException>();
    }

    [Fact]
    public void Mask_matches_typescript()
    {
        foreach (var vector in ParityVectors.Get("mask").EnumerateArray())
        {
            ConnectorSecretProtector.Mask(vector[0].GetString()!).Should().Be(vector[1].GetString());
        }
    }

    [Fact]
    public void Mfa_envelopes_from_typescript_decrypt_for_app_versioned_and_legacy_keys()
    {
        var options = TestOptions.Create();
        foreach (var key in ParityVectors.Get("mfa.keys").EnumerateObject())
        {
            options.Mfa.Keys[key.Name] = key.Value.GetString()!;
        }

        var protector = new MfaSecretProtector(TestOptions.Secret(), TestOptions.Wrap(options));
        foreach (var vector in ParityVectors.Get("mfa.envelopes").EnumerateArray())
        {
            protector.Unprotect(vector.GetProperty("envelope").GetString()!, vector.GetProperty("userId").GetString()!)
                .Should().Be(vector.GetProperty("secret").GetString());
        }
    }

    [Fact]
    public void Mfa_envelope_is_bound_to_user_and_uses_active_key()
    {
        var options = TestOptions.Create(o => o.Mfa.KeyId = "mfa-v2");
        options.Mfa.Keys["mfa-v2"] = Base64Url.Encode(RandomNumberGenerator.GetBytes(32));
        var protector = new MfaSecretProtector(TestOptions.Secret(), TestOptions.Wrap(options));
        var envelope = protector.Protect("JBSWY3DPEHPK3PXP", "usr_a");
        envelope.Should().StartWith("mfa-v2.");
        protector.Unprotect(envelope, "usr_a").Should().Be("JBSWY3DPEHPK3PXP");
        FluentActions.Invoking(() => protector.Unprotect(envelope, "usr_b")).Should().Throw<CryptographicException>();
    }

    [Fact]
    public void Health_envelopes_from_typescript_open_and_round_trip()
    {
        var options = TestOptions.Create();
        foreach (var ring in ParityVectors.Get("health.keys").EnumerateObject())
        {
            options.Health.Keys[ring.Name] = ring.Value.GetString()!;
        }

        var protector = new HealthDataProtector(TestOptions.Secret(), TestOptions.Wrap(options), NullLogger<HealthDataProtector>.Instance);
        var record = ParityVectors.Get("health.record");
        var key = new HealthRecordKey(
            record.GetProperty("branchId").GetString()!, record.GetProperty("memberId").GetString()!, record.GetProperty("assessmentId").GetString()!);
        foreach (var vector in ParityVectors.Get("health.envelopes").EnumerateArray())
        {
            var opened = protector.Open(vector.GetProperty("stored").GetString()!, null, key);
            opened.MeasuresJson.Should().Be(vector.GetProperty("measuresJson").GetString());
            opened.Notes.Should().Be(vector.GetProperty("notes").ValueKind == JsonValueKind.Null ? null : vector.GetProperty("notes").GetString());
        }

        var sealedText = protector.Seal(new HealthPayload("{\"a\": 1}", "note"), key);
        sealedText.Should().StartWith("{\"frg_hd1\":\"app.");
        protector.Open(sealedText, null, key).Should().Be(new HealthPayload("{\"a\": 1}", "note"));
        protector.Open(sealedText, null, key with { MemberId = "mem_2" }).MeasuresJson.Should().Be(sealedText);
        protector.Open("{\"weight\": 70}", "legacy", key).Should().Be(new HealthPayload("{\"weight\": 70}", "legacy"));
    }
}
