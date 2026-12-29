using Forge.Application.Abstractions;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Billing.Application.Ledger;

/// <summary>What is left of a payment after a refund.</summary>
internal sealed record RefundRemainder(long RemainingRefundableMinor, long UnallocatedMinor);

/// <summary>The ledger side of a refund (services/payment-ledger.ts), the same whether the money goes back by hand or online.</summary>
internal static class RefundLedger
{
    public static async Task<LockedPayment> LockPaymentAsync(ILedgerStore store, string branchId, string paymentId, CancellationToken ct) =>
        await store.LockPaymentAsync(branchId, paymentId, ct).ConfigureAwait(false) ?? throw Problem.Missing("Payment not found.");

    /// <summary>
    /// Locks the invoices and refuses a refund that is more than is left, or whose part beyond unallocated credit is not
    /// taken off invoices this payment is on.
    /// </summary>
    public static async Task<RefundRemainder> CheckAsync(
        ILedgerStore store, string branchId, LockedPayment payment, RefundInput refund, CancellationToken ct)
    {
        await Ledgers.LockInvoicesAsync(store, branchId, refund.Deallocations.Select(d => d.InvoiceId), ct).ConfigureAwait(false);
        var ledger = await store.LedgerAsync(payment.Id, ct).ConfigureAwait(false);
        var original = payment.AmountMinor;
        if (refund.AmountMinor > original - ledger.Refunded)
        {
            throw Problem.Conflict("Refund exceeds remaining refundable amount.", "refund-exceeds-payment");
        }

        var credit = original - ledger.Allocated - ledger.Refunded;
        var required = refund.AmountMinor > credit ? refund.AmountMinor - credit : 0;
        var deallocated = refund.Deallocations.Sum(d => d.AmountMinor);
        if (required != deallocated)
        {
            throw Problem.Invalid("Deallocation sum must equal the portion of the refund exceeding unallocated credit.");
        }

        var byInvoice = new Dictionary<string, long>(ledger.AllocationByInvoice, StringComparer.Ordinal);
        foreach (var item in refund.Deallocations)
        {
            var balance = byInvoice.GetValueOrDefault(item.InvoiceId) - item.AmountMinor;
            if (balance < 0)
            {
                throw Problem.Invalid("Deallocation exceeds the net amount allocated to an invoice from this payment.");
            }

            byInvoice[item.InvoiceId] = balance;
        }

        return new RefundRemainder(original - ledger.Refunded - refund.AmountMinor, credit + deallocated - refund.AmountMinor);
    }

    public static async Task<(RefundRecord Refund, List<AllocationRow> NegativeAllocations)> WriteAsync(
        ILedgerStore store, string branchId, string approvedBy, string requestedBy, LockedPayment payment, RefundInput refund, Instant now, CancellationToken ct)
    {
        var recorded = new RefundRecord(ForgeId.New("ref"), payment.Id, refund.AmountMinor, refund.Reason);
        await store.InsertRefundAsync(branchId, recorded, approvedBy, requestedBy, now, ct).ConfigureAwait(false);
        var negative = Ledgers.Rows(refund.Deallocations, refund: true);
        await store.InsertAllocationsAsync(branchId, payment.Id, negative, recorded.Id, refund.Reason, approvedBy, ct).ConfigureAwait(false);
        return (recorded, negative);
    }
}
