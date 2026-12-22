using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace Forge.Modules.Integrations.Domain;

/// <summary>
/// <c>verifyRazorpaySignature()</c> (provider-crypto.ts). Payment webhooks are Razorpay only: <c>X-Razorpay-Signature</c>
/// carries the hex HMAC-SHA256 of the exact raw body under the webhook secret, compared in constant time.
/// Secrets shorter than 24 characters never verify.
/// </summary>
public static partial class WebhookSignature
{
    public const string RazorpayHeader = "X-Razorpay-Signature";

    public static bool VerifyRazorpay(string rawBody, string? signatureHeader, string secret)
    {
        ArgumentNullException.ThrowIfNull(rawBody);
        var sig = (signatureHeader ?? string.Empty).Trim();
        if (sig.Length == 0 || string.IsNullOrEmpty(secret) || secret.Length < 24 || !HexPattern().IsMatch(sig))
        {
            return false;
        }

        var expected = HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), Encoding.UTF8.GetBytes(rawBody));
        return CryptographicOperations.FixedTimeEquals(expected, Convert.FromHexString(sig));
    }

    [GeneratedRegex("^[a-fA-F0-9]{64}$")]
    private static partial Regex HexPattern();
}
