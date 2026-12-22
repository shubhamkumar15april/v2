using System.Text;
using Forge.Infrastructure.Crypto;
using NodaTime;

namespace Forge.UnitTests.Infrastructure;

/// <summary>RFC 6238 (SHA-1) as <c>checkTotp()</c> computes it: 6 digits, 30-second steps, one step of drift.</summary>
public sealed class TotpTests
{
    private static readonly byte[] RfcKey = Encoding.ASCII.GetBytes("12345678901234567890");

    [Theory]
    [InlineData(59L, "287082")]
    [InlineData(1111111109L, "081804")]
    [InlineData(1234567890L, "005924")]
    [InlineData(2000000000L, "279037")]
    public void Codes_match_the_rfc_6238_vectors_truncated_to_six_digits(long unixSeconds, string expected) =>
        Totp.Code(RfcKey, unixSeconds / 30).Should().Be(expected);

    [Fact]
    public void Base32_decodes_without_padding_and_drops_partial_bytes() =>
        Totp.DecodeBase32("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ").Should().Equal(RfcKey);

    [Fact]
    public void Match_accepts_one_step_of_drift_and_returns_the_matched_step()
    {
        const string secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
        var now = Instant.FromUnixTimeSeconds(1111111109);
        var step = 1111111109L / 30;
        Totp.Match(secret, " 081804 ", now).Should().Be(step);
        Totp.Match(secret, Totp.Code(RfcKey, step - 1), now).Should().Be(step - 1);
        Totp.Match(secret, Totp.Code(RfcKey, step + 1), now).Should().Be(step + 1);
        Totp.Match(secret, Totp.Code(RfcKey, step + 2), now).Should().BeNull();
        Totp.Match(secret, null, now).Should().BeNull();
    }
}
