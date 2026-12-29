using System.Text.Json.Serialization;
using Forge.Application.Abstractions;

namespace Forge.Modules.Billing.Application.Ledger;

/// <summary>
/// A refund asked of Razorpay, or one that a second person decides about, as <c>GET /payments/{id}</c>, the 202 of
/// <c>POST /payments/{id}/refunds</c> and a decision show it. Only the payment says whether the reader asked for it.
/// </summary>
public sealed record PaymentRefundRequestItem(
    string Id, long AmountMinor, string Reason, string Status, string? FailureReason, string? RefundId, string CreatedAt,
    string? RequestedByName, string? DecidedByName,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? RequestedByMe = null);

/// <summary>The stored request with the payment it belongs to.</summary>
public sealed record RefundRequestRow(
    string Id,
    string PaymentId,
    string? PaymentReference,
    long AmountMinor,
    string Currency,
    string Reason,
    IReadOnlyList<AllocationRequest> Deallocations,
    string Status,
    string? ProviderRefundId,
    string CreatedBy,
    string? DecidedBy);

public sealed record NewRefundRequest(
    string Id, string BranchId, string PaymentId, long AmountMinor, string Currency, string Reason,
    IReadOnlyList<AllocationRequest> Deallocations, string CreatedBy, string Status, string Provider);

/// <summary>What the provider's answer changes on a request.</summary>
public sealed record RefundRequestOutcome(string Status, string ProviderRefundId, string? RefundId, string? Error);

/// <summary>An event for the owner's alerts, under the webhook's own event id.</summary>
public sealed record RefundAlert(
    string Id, string BranchId, string EventType, string ProviderRefundId, string PaymentId, long AmountMinor, string Currency,
    string ReconciliationStatus);

/// <summary><c>payment_refund_requests</c> (refunds.ts).</summary>
public interface IRefundRequestStore
{
    /// <summary><c>pending</c> or <c>awaiting_approval</c> while a refund of the payment is not finished.</summary>
    Task<string?> OpenStatusAsync(string paymentId, CancellationToken cancellationToken);

    /// <summary>Locks a request; null when it does not exist.</summary>
    Task<(string Status, bool ThroughProvider)?> LockAsync(string branchId, string requestId, CancellationToken cancellationToken);

    Task DecideAsync(string branchId, string requestId, string status, string? refundId, string decidedBy, CancellationToken cancellationToken);

    Task InsertAsync(NewRefundRequest request, CancellationToken cancellationToken);

    Task<RefundRequestRow?> FindAsync(string branchId, string requestId, CancellationToken cancellationToken);

    Task<PaymentRefundRequestItem?> ItemAsync(string branchId, string requestId, CancellationToken cancellationToken);

    /// <summary>The payment's requests, oldest first.</summary>
    Task<IReadOnlyList<PaymentRefundRequestItem>> ListAsync(string paymentId, string readerId, CancellationToken cancellationToken);

    Task UpdateAsync(string branchId, string requestId, RefundRequestOutcome outcome, CancellationToken cancellationToken);

    /// <summary>Marks a pending request the provider never took as failed; false when it was no longer pending.</summary>
    Task<bool> FailAsync(string branchId, string requestId, string reason, CancellationToken cancellationToken);

    Task InsertAlertAsync(RefundAlert alert, CancellationToken cancellationToken);

    /// <summary>Branches, closed ones too, with a waiting refund to ask about now.</summary>
    Task<IReadOnlyList<string>> BranchesDueAsync(CancellationToken cancellationToken);

    /// <summary>Claims the branch's waiting refunds that are due, so two runs never ask about the same one.</summary>
    Task<IReadOnlyList<string>> ClaimDueAsync(string branchId, int take, CancellationToken cancellationToken);
}
