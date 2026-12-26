using System.Text.Json;
using NodaTime;

namespace Forge.Application.Abstractions;

/// <summary>The Razorpay API keys of a branch (decrypted).</summary>
public sealed record PaymentGatewayKeys(string KeyId, string KeySecret)
{
    /// <summary><c>isTestKey()</c>: test keys take no real money.</summary>
    public static bool IsTest(string? keyId) => keyId?.StartsWith("rzp_test_", StringComparison.Ordinal) == true;
}

/// <summary>Money the provider captured on a link.</summary>
public sealed record CapturedPayment(string Id, long AmountMinor);

/// <summary>A payment link: <c>created</c>, <c>partially_paid</c>, <c>paid</c>, <c>cancelled</c> or <c>expired</c>.</summary>
public sealed record PaymentLink(string Id, string Url, string Status, CapturedPayment? Captured);

public sealed record NewPaymentLink(
    string ReferenceId, long AmountMinor, string Currency, string Description, Instant ExpiresAt, IReadOnlyDictionary<string, string> Notes);

/// <summary>
/// A refund as the provider reports it: <c>pending</c>, <c>processed</c> or <c>failed</c>. <paramref name="RequestId"/> is
/// Forge's refund request, null for a refund made in the provider's own account.
/// </summary>
public sealed record ProviderRefund(string Id, long AmountMinor, string Status, string? RequestId)
{
    /// <summary>Forge's refund request ids start with this, so a webhook can be recognised as one of ours.</summary>
    public const string RequestPrefix = "rfr";

    private const int MaxId = 64;

    /// <summary><c>readRefund()</c>: a refund entity from an answer or a signed webhook; null when it is not one.</summary>
    public static ProviderRefund? Read(JsonElement? raw)
    {
        if (raw is not { ValueKind: JsonValueKind.Object } refund
            || Text(refund, "id") is not { Length: > 0 and <= MaxId } id
            || !refund.TryGetProperty("amount", out var amount) || amount.ValueKind != JsonValueKind.Number
            || amount.GetDouble() is not (> 0 and <= 9_007_199_254_740_991) || !double.IsInteger(amount.GetDouble()))
        {
            return null;
        }

        var receipt = Text(refund, "receipt");
        return new ProviderRefund(
            id,
            (long)amount.GetDouble(),
            Text(refund, "status") ?? string.Empty,
            receipt is { Length: <= MaxId } && receipt.StartsWith(RequestPrefix + "_", StringComparison.Ordinal) ? receipt : null);
    }

    private static string? Text(JsonElement source, string name) =>
        source.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;
}

/// <summary>
/// A refund to ask for: the provider's payment id, and Forge's request, which is the refund's receipt and the key that
/// makes sending it twice safe.
/// </summary>
public sealed record NewProviderRefund(string PaymentId, string RequestId, long AmountMinor);

/// <summary>
/// The Razorpay API (port of platform/razorpay.ts). Failures are problems: 502 <c>payment-provider-unavailable</c>, 409
/// <c>payment-provider-keys-rejected</c>; a refusal of one call is a <see cref="PaymentGatewayRefusalException"/>.
/// </summary>
public interface IPaymentGateway
{
    /// <summary>Proves the keys work with a call that reads one payment and changes nothing.</summary>
    Task VerifyKeysAsync(PaymentGatewayKeys keys, CancellationToken cancellationToken);

    Task<PaymentLink> CreateLinkAsync(PaymentGatewayKeys keys, NewPaymentLink link, CancellationToken cancellationToken);

    Task<PaymentLink> GetLinkAsync(PaymentGatewayKeys keys, string linkId, CancellationToken cancellationToken);

    /// <summary>The link already made for this reference, when an earlier answer was lost.</summary>
    Task<PaymentLink?> FindLinkAsync(PaymentGatewayKeys keys, string referenceId, CancellationToken cancellationToken);

    Task<PaymentLink> CancelLinkAsync(PaymentGatewayKeys keys, string linkId, CancellationToken cancellationToken);

    /// <summary>Sends money back to whoever paid. The same request id always means the same refund.</summary>
    Task<ProviderRefund> CreateRefundAsync(PaymentGatewayKeys keys, NewProviderRefund refund, CancellationToken cancellationToken);

    /// <summary>The refund already made for this request, when an earlier answer was lost or it was still on its way.</summary>
    Task<ProviderRefund?> FindRefundAsync(PaymentGatewayKeys keys, string paymentId, string requestId, CancellationToken cancellationToken);
}

/// <summary>The provider understood the call and refused it; the message is its own, redacted.</summary>
public sealed class PaymentGatewayRefusalException : Exception
{
    public PaymentGatewayRefusalException()
    {
    }

    public PaymentGatewayRefusalException(string message)
        : base(message)
    {
    }

    public PaymentGatewayRefusalException(string message, Exception innerException)
        : base(message, innerException)
    {
    }

    /// <summary>The provider's HTTP status; 409 means it is still working on the same request.</summary>
    public int Status { get; init; } = 400;
}
