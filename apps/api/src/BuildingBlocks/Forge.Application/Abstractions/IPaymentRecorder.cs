using NodaTime;

namespace Forge.Application.Abstractions;

/// <summary>One requested allocation or deallocation.</summary>
public sealed record AllocationRequest(string InvoiceId, long AmountMinor);

/// <summary>One stored allocation row (property order as <c>insertAllocations()</c> returns it).</summary>
public sealed record AllocationRow(string InvoiceId, long AmountMinor, string Id);

/// <summary>Money that came in. <c>ReceivedAt</c> only when that was not now.</summary>
public sealed record IncomingPayment(
    string BranchId, string MemberId, long AmountMinor, string Currency, string Method, string? ExternalReference, string RecordedBy,
    Instant? ReceivedAt = null);

/// <summary>The payment written and what it paid for.</summary>
public sealed record SavedPayment(string Id, IReadOnlyList<AllocationRow> Allocations);

/// <summary>
/// Public contract of the Billing module: <c>recordPayment()</c> in payment-ledger.ts. Records money that came in and what it
/// pays for, in the ambient transaction: the one way in, for the desk and for online payments alike. The invoices must be
/// locked and the allocations checked against what is left to pay.
/// </summary>
public interface IPaymentRecorder
{
    Task<SavedPayment> RecordAsync(IncomingPayment payment, IReadOnlyList<AllocationRequest> allocations, CancellationToken cancellationToken);
}
