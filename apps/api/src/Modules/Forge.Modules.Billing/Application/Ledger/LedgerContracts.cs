namespace Forge.Modules.Billing.Application.Ledger;

/// <summary>Shown on every payment: Forge records payments by hand and never verifies them.</summary>
public static class PaymentDisclaimer
{
    /// <summary>Only payments that came from Razorpay itself were confirmed by anyone but the desk.</summary>
    public static string For(string method) =>
        method == "razorpay" ? "Confirmed by Razorpay." : "Recorded manually. Not verified by a bank or payment provider.";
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
    InvoiceIssuedAs IssuedAs,
    IReadOnlyList<InvoiceLineItem> Lines,
    InvoiceDiscount? Discount,
    IReadOnlyList<InvoicePaymentItem> Payments,
    WaitingOnlinePayment? OnlinePayment);

/// <summary>What the printed invoice says: the names and address it was issued with, or today's where they were not kept.</summary>
public sealed record InvoiceIssuedAs(string? MemberName, string BranchName, string? BranchAddress);

/// <summary>A payment link somebody can still pay on this invoice; the desk picks it up again.</summary>
public sealed record WaitingOnlinePayment(string Id, long AmountMinor, string ExpiresAt);

/// <summary>
/// The discount given when the membership on this invoice was sold (WF-22); the line already carries the discounted
/// price.
/// </summary>
public sealed record InvoiceDiscount(long ListPriceMinor, long DiscountMinor, string? Reason);

/// <summary>A payment applied to an invoice: its net allocation to the invoice (refunds and reallocations deducted).</summary>
public sealed record InvoicePaymentItem(string PaymentId, string ReceivedAt, string Method, string? ExternalReference, long AllocatedMinor);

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
    string Disclaimer,
    IReadOnlyList<PaymentRefundRequestItem> RefundRequests,
    bool CanRefundOnline);

/// <summary>The payment part of the 201 body of <c>POST /payments</c>.</summary>
public sealed record RecordedPayment(string Id, string MemberId, long AmountMinor, long NetAllocatedMinor, long UnallocatedMinor, string Currency, string Method);

/// <summary><c>POST /payments</c>.</summary>
public sealed record PaymentRecorded(RecordedPayment Payment, IReadOnlyList<AllocationRow> Allocations);

/// <summary>The refund part of <c>POST /payments/{id}/refunds</c>.</summary>
public sealed record RefundRecord(string Id, string PaymentId, long AmountMinor, string Reason);

/// <summary><c>POST /payments/{id}/refunds</c>.</summary>
public sealed record PaymentRefunded(RefundRecord Refund, IReadOnlyList<AllocationRow> NegativeAllocations, long RemainingRefundableMinor, long UnallocatedMinor);

/// <summary>A payment locked for a ledger write.</summary>
public sealed record LockedPayment(string Id, string MemberId, long AmountMinor, string Currency, string Method, string? ExternalReference);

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

    Task<(InvoiceListItem Invoice, string? VoidReason, InvoiceIssuedAs IssuedAs)?> InvoiceAsync(string branchId, string invoiceId, string? onlyMemberId, CancellationToken cancellationToken);

    Task<IReadOnlyList<InvoiceLineItem>> InvoiceLinesAsync(string invoiceId, CancellationToken cancellationToken);

    /// <summary>Payments applied to the invoice, oldest first, with each payment's net allocation.</summary>
    Task<IReadOnlyList<InvoicePaymentItem>> InvoicePaymentsAsync(string branchId, string invoiceId, CancellationToken cancellationToken);

    /// <summary>The WF-22 discount of the membership the invoice sold, from its created/renewed event; null when none.</summary>
    Task<InvoiceDiscount?> InvoiceDiscountAsync(string branchId, string invoiceId, CancellationToken cancellationToken);

    /// <summary><c>waitingOnlinePayment()</c>.</summary>
    Task<WaitingOnlinePayment?> WaitingOnlinePaymentAsync(string branchId, string invoiceId, CancellationToken cancellationToken);

    /// <summary><c>lockInvoices()</c>: locks the invoices in id order and returns them by due date with net allocations.</summary>
    Task<IReadOnlyList<LockedInvoice>> LockInvoicesAsync(string branchId, IReadOnlyList<string> invoiceIds, CancellationToken cancellationToken);

    Task VoidInvoiceAsync(string invoiceId, string reason, string actorUserId, CancellationToken cancellationToken);

    /// <summary><c>lockPayableInvoices()</c>: finds and locks the member's payable invoices in this currency (auto-allocation candidates).</summary>
    Task<IReadOnlyList<LockedInvoice>> LockPayableInvoicesAsync(string branchId, string memberId, string currency, CancellationToken cancellationToken);

    Task<IReadOnlyList<PaymentListItem>> PaymentsAsync(PaymentFilter filter, PaymentCursor? after, int take, CancellationToken cancellationToken);

    Task<PaymentListItem?> PaymentAsync(string branchId, string paymentId, CancellationToken cancellationToken);

    Task<IReadOnlyList<PaymentAllocationItem>> PaymentAllocationsAsync(string paymentId, CancellationToken cancellationToken);

    Task<IReadOnlyList<PaymentRefundItem>> PaymentRefundsAsync(string paymentId, CancellationToken cancellationToken);

    /// <summary><c>lockPayment()</c>: transaction advisory lock on the payment, then the row (null when absent).</summary>
    Task<LockedPayment?> LockPaymentAsync(string branchId, string paymentId, CancellationToken cancellationToken);

    Task<PaymentLedger> LedgerAsync(string paymentId, CancellationToken cancellationToken);

    /// <summary>
    /// Called right before cash is written: waits for a cash desk that is being closed, so the cash counts either in that
    /// desk or after it, never in neither. Take the time afterwards. Cash saved side by side does not wait.
    /// </summary>
    Task JoinCashDeskAsync(string branchId, CancellationToken cancellationToken);

    Task InsertPaymentAsync(NewPayment payment, CancellationToken cancellationToken);

    /// <summary>Inserts allocation rows and recomputes the touched invoices' statuses.</summary>
    Task InsertAllocationsAsync(
        string branchId, string paymentId, IReadOnlyList<AllocationRow> allocations, string? refundId, string? reason, string actorUserId,
        CancellationToken cancellationToken);

    Task InsertRefundAsync(string branchId, RefundRecord refund, string actorUserId, NodaTime.Instant now, CancellationToken cancellationToken);
}
