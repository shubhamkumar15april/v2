using Forge.Application.Abstractions;
using Forge.SharedKernel.Identifiers;
using NodaTime;

namespace Forge.Modules.Billing.Application.Ledger;

/// <inheritdoc cref="IPaymentRecorder"/>
public sealed class PaymentRecorder(ILedgerStore store, IClock clock) : IPaymentRecorder
{
    public async Task<SavedPayment> RecordAsync(
        IncomingPayment payment, IReadOnlyList<AllocationRequest> allocations, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(payment);
        ArgumentNullException.ThrowIfNull(allocations);
        if (payment.Method == "cash")
        {
            await store.JoinCashDeskAsync(payment.BranchId, cancellationToken).ConfigureAwait(false);
        }

        var id = ForgeId.New("pay");
        var now = clock.GetCurrentInstant();
        await store.InsertPaymentAsync(
                new NewPayment(
                    id, payment.BranchId, payment.MemberId, payment.AmountMinor, payment.Currency, payment.Method, payment.ReceivedAt ?? now,
                    payment.ExternalReference, payment.RecordedBy, now),
                cancellationToken)
            .ConfigureAwait(false);
        var rows = Ledgers.Rows(allocations, refund: false);
        await store.InsertAllocationsAsync(payment.BranchId, id, rows, null, null, payment.RecordedBy, cancellationToken).ConfigureAwait(false);
        return new SavedPayment(id, rows);
    }
}
