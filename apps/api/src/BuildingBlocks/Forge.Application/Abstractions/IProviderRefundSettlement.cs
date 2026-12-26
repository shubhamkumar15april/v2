namespace Forge.Application.Abstractions;

/// <summary><c>matched</c>, <c>duplicate</c> or <c>unmatched</c>; the payment is null when Forge did not ask for the refund.</summary>
public sealed record ProviderRefundSettled(string Status, string? PaymentId);

/// <summary>
/// Public contract of the Billing module (<c>settleRefund()</c> in refunds.ts): records what the provider says about a
/// refund Forge asked for, once, whichever of the answer, the webhook and the five-minute job sees it first.
/// </summary>
public interface IProviderRefundSettlement
{
    /// <summary>The source is <c>online</c> (an answer to Forge) or <c>webhook</c>; it names the author in the audit log.</summary>
    Task<ProviderRefundSettled> SettleAsync(
        string branchId, string requestId, ProviderRefund refund, string source, CancellationToken cancellationToken);
}
