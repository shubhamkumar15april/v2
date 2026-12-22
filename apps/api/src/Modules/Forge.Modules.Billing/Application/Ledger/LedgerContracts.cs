namespace Forge.Modules.Billing.Application.Ledger;

/// <summary>Shown on every payment: Forge records payments by hand and never verifies them.</summary>
public static class PaymentDisclaimer
{
    public const string Text = "Recorded manually. Not verified by a bank or payment provider.";
}

/// <summary>An invoice row of <c>GET /invoices</c>.</summary>
public sealed record InvoiceListItem(
    string Id,
    string Number,
    string MemberId,
    string? MemberCode,
    string? MemberName,
    string IssueDate,
    string DueDate,
    string Status,
    long TotalMinor,
    long AllocatedMinor,
    long OutstandingMinor,
    string Currency,
    int Version);

/// <summary>Keyset position of an invoice page (newest issue date first).</summary>
public sealed record InvoiceCursor(string IssueDate, string Id);

/// <summary>One page of invoices.</summary>
public sealed record InvoicePage(IReadOnlyList<InvoiceListItem> Items, string? NextCursor);

/// <summary>An invoice line.</summary>
public sealed record InvoiceLineItem(string Id, string InvoiceId, string Description, int Quantity, long UnitPriceMinor, long AmountMinor, string? PlanVersionId);

/// <summary><c>GET /invoices/{id}</c>.</summary>
public sealed record InvoiceDetail(
    string Id,
    string Number,
    string MemberId,
    string? MemberCode,
    string? MemberName,
    string IssueDate,
    string DueDate,
    string Status,
    long TotalMinor,
    long AllocatedMinor,
    long OutstandingMinor,
    string Currency,
    int Version,
    string? VoidReason,
    IReadOnlyList<InvoiceLineItem> Lines);

/// <summary><c>POST /invoices/{id}/void</c>.</summary>
public sealed record InvoiceVoided(string Id, string Number, string Status, string VoidReason);

/// <summary>An invoice locked for a ledger write, with its net allocations.</summary>
public sealed record LockedInvoice(string Id, string Number, string MemberId, string Currency, string Status, int Version, string DueDate, long TotalMinor, long AllocatedMinor);

/// <summary>A requested allocation (or deallocation) of a payment to an invoice.</summary>
public sealed record AllocationRequest(string InvoiceId, long AmountMinor);

/// <summary>A stored allocation as the write responses return it (negative for refund deallocations).</summary>
public sealed record AllocationRow(string InvoiceId, long AmountMinor, string Id);

/// <summary>A payment row of <c>GET /payments</c>.</summary>
public sealed record PaymentListItem(
    string Id,
    string MemberId,
    string? MemberCode,
    string? MemberName,
    long AmountMinor,
    long NetAllocatedMinor,
    long RefundedMinor,
    long UnallocatedMinor,
    string Currency,
    string Method,
    string ReceivedAt,
    string? ExternalReference,
    string Disclaimer);

/// <summary>Keyset position of a payment page (newest received first).</summary>
public sealed record PaymentCursor(string ReceivedAt, string Id);

/// <summary>One page of payments.</summary>
public sealed record PaymentPage(IReadOnlyList<PaymentListItem> Items, string? NextCursor);

/// <summary>An allocation row of <c>GET /payments/{id}</c>.</summary>
public sealed record PaymentAllocationItem(string Id, string InvoiceId, long AmountMinor, string? RefundId, string? Reason);

/// <summary>A refund row of <c>GET /payments/{id}</c>.</summary>
public sealed record PaymentRefundItem(string Id, long AmountMinor, string Reason, string CreatedAt);

/// <summary><c>GET /payments/{id}</c>.</summary>
public sealed record PaymentDetail(
    string Id,
    string MemberId,
    string? MemberCode,
    string? MemberName,
    long AmountMinor,
    long NetAllocatedMinor,
    long RefundedMinor,
    long UnallocatedMinor,
    string Currency,
    string Method,
    string ReceivedAt,
    string? ExternalReference,
    IReadOnlyList<PaymentAllocationItem> Allocations,
    IReadOnlyList<PaymentRefundItem> Refunds,
    string Disclaimer);

/// <summary>The payment part of the 201 body of <c>POST /payments</c>.</summary>
public sealed record RecordedPayment(string Id, string MemberId, long AmountMinor, long NetAllocatedMinor, long UnallocatedMinor, string Currency, string Method);

/// <summary><c>POST /payments</c>.</summary>
public sealed record PaymentRecorded(RecordedPayment Payment, IReadOnlyList<AllocationRow> Allocations);

/// <summary><c>POST /payments/{id}/allocate</c>.</summary>
public sealed record PaymentAllocated(string PaymentId, long UnallocatedMinor);

/// <summary>The refund part of <c>POST /payments/{id}/refunds</c>.</summary>
public sealed record RefundRecord(string Id, string PaymentId, long AmountMinor, string Reason);

/// <summary><c>POST /payments/{id}/refunds</c>.</summary>
public sealed record PaymentRefunded(RefundRecord Refund, IReadOnlyList<AllocationRow> NegativeAllocations, long RemainingRefundableMinor, long UnallocatedMinor);

/// <summary>A payment locked for a ledger write.</summary>
public sealed record LockedPayment(string Id, string MemberId, long AmountMinor, string Currency);

/// <summary>Net allocations per invoice and refunds of one payment (<c>ledgers()</c>).</summary>
public sealed record PaymentLedger(IReadOnlyDictionary<string, long> AllocationByInvoice, long Allocated, long Refunded);

/// <summary>A new payment row.</summary>
public sealed record NewPayment(
    string Id, string BranchId, string MemberId, long AmountMinor, string Currency, string Method, NodaTime.Instant ReceivedAt,
    string? ExternalReference, string RecordedBy, NodaTime.Instant CreatedAt);

/// <summary>Invoice list filters.</summary>
public sealed record InvoiceFilter(string BranchId, string? Status, string? MemberId, string? Pattern, string? From, string? To);

/// <summary>Payment list filters.</summary>
public sealed record PaymentFilter(string BranchId, string? MemberId, string? Pattern, string? From, string? To, string TimeZone);

/// <summary>Ledger persistence for invoices and payments (billing.ts SQL).</summary>
public interface ILedgerStore
{
    Task<IReadOnlyList<InvoiceListItem>> InvoicesAsync(InvoiceFilter filter, InvoiceCursor? after, int take, CancellationToken cancellationToken);

    Task<(InvoiceListItem Invoice, string? VoidReason)?> InvoiceAsync(string branchId, string invoiceId, string? onlyMemberId, CancellationToken cancellationToken);

    Task<IReadOnlyList<InvoiceLineItem>> InvoiceLinesAsync(string invoiceId, CancellationToken cancellationToken);

    /// <summary>How many of <paramref name="planVersionIds"/> belong to plans of the branch.</summary>
    Task<int> BranchPlanVersionCountAsync(string branchId, IReadOnlyList<string> planVersionIds, CancellationToken cancellationToken);

    /// <summary><c>lockInvoices()</c>: locks the invoices in id order and returns them by due date with net allocations.</summary>
    Task<IReadOnlyList<LockedInvoice>> LockInvoicesAsync(string branchId, IReadOnlyList<string> invoiceIds, CancellationToken cancellationToken);

    Task VoidInvoiceAsync(string invoiceId, string reason, string actorUserId, CancellationToken cancellationToken);

    /// <summary>The member's payable invoices in this currency (auto-allocation candidates).</summary>
    Task<IReadOnlyList<string>> PayableInvoiceIdsAsync(string branchId, string memberId, string currency, CancellationToken cancellationToken);

    Task<IReadOnlyList<PaymentListItem>> PaymentsAsync(PaymentFilter filter, PaymentCursor? after, int take, CancellationToken cancellationToken);

    Task<PaymentListItem?> PaymentAsync(string branchId, string paymentId, CancellationToken cancellationToken);

    Task<IReadOnlyList<PaymentAllocationItem>> PaymentAllocationsAsync(string paymentId, CancellationToken cancellationToken);

    Task<IReadOnlyList<PaymentRefundItem>> PaymentRefundsAsync(string paymentId, CancellationToken cancellationToken);

    /// <summary><c>lockPayment()</c>: transaction advisory lock on the payment, then the row (null when absent).</summary>
    Task<LockedPayment?> LockPaymentAsync(string branchId, string paymentId, CancellationToken cancellationToken);

    Task<PaymentLedger> LedgerAsync(string paymentId, CancellationToken cancellationToken);

    Task InsertPaymentAsync(NewPayment payment, CancellationToken cancellationToken);

    /// <summary>Inserts allocation rows and recomputes the touched invoices' statuses.</summary>
    Task InsertAllocationsAsync(
        string branchId, string paymentId, IReadOnlyList<AllocationRow> allocations, string? refundId, string? reason, string actorUserId,
        CancellationToken cancellationToken);

    Task InsertRefundAsync(string branchId, RefundRecord refund, string actorUserId, NodaTime.Instant now, CancellationToken cancellationToken);
}
