using Forge.Application.Abstractions;
using Forge.SharedKernel.Identifiers;

namespace Forge.Modules.Billing.Application.Ledger;

/// <summary>
/// When a refund needs a second person, and the requests that wait for one (refunds.ts). Works for the signed-in person's
/// branch, inside the caller's transaction.
/// </summary>
public sealed class RefundApprovals(
    ICurrentSession currentSession, IRefundRequestStore store, IDatabaseSchema schema, IApprovals approvals, IAuditWriter audit)
{
    /// <summary>Marks a refund that was recorded by hand.</summary>
    public const string ByHand = "manual";

    public Task<bool> ReadyAsync(CancellationToken ct) => schema.HasColumnAsync("forge.payment_refund_requests", "decided_by", ct);

    /// <summary>Whether this refund is more than one person may give back alone.</summary>
    public async Task<bool> AreNeededAsync(long amountMinor, string currency, CancellationToken ct) =>
        await ReadyAsync(ct).ConfigureAwait(false)
        && await approvals.OverLimitAsync(ApprovalKinds.Refund, amountMinor, currency, ct).ConfigureAwait(false);

    /// <summary>Stores what is asked for: <c>pending</c> goes to Razorpay next, <c>awaiting_approval</c> waits for somebody else.</summary>
    public async Task<string> StoreAsync(LockedPayment payment, RefundInput refund, string status, string provider, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(payment);
        ArgumentNullException.ThrowIfNull(refund);
        var session = currentSession.Require();
        var id = ForgeId.New(ProviderRefund.RequestPrefix);
        await store.InsertAsync(
                new NewRefundRequest(
                    id, session.BranchId, payment.Id, refund.AmountMinor, payment.Currency, refund.Reason, refund.Deallocations, session.UserId, status, provider),
                ct)
            .ConfigureAwait(false);
        await audit.WriteAsync(
                status == "pending" ? "payment.refund_requested" : "payment.refund_approval_requested",
                "payment_refund_request",
                id,
                new Dictionary<string, object?> { ["paymentId"] = payment.Id, ["amountMinor"] = refund.AmountMinor, ["provider"] = provider },
                cancellationToken: ct)
            .ConfigureAwait(false);
        return id;
    }

    public async Task<PaymentRefundRequestItem> ItemAsync(string requestId, CancellationToken ct) =>
        (await store.ItemAsync(currentSession.Require().BranchId, requestId, ct).ConfigureAwait(false))!;
}
