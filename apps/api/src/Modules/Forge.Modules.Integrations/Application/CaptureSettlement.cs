using Forge.SharedKernel.Identifiers;
using NodaTime;

namespace Forge.Modules.Integrations.Application;

/// <summary>Money Razorpay captured, and the invoice it names.</summary>
public sealed record Capture(string? InvoiceId, string? InvoiceNumber, string PaymentReference, long AmountMinor, string Currency, string RecordedBy);

/// <summary><c>matched</c>, <c>duplicate</c> (already in the ledger) or <c>unmatched</c> (fits no open invoice; nothing written).</summary>
public sealed record Settlement(string Status, string? PaymentId, string? InvoiceId)
{
    public static readonly Settlement Unmatched = new("unmatched", null, null);

    /// <summary>The state of the payment request the capture belongs to.</summary>
    public string RequestStatus => Status == "unmatched" ? "review" : "paid";
}

/// <summary>
/// <c>settleCapture()</c> (online-payments.ts): records a captured payment once per Razorpay payment id, whether the webhook
/// or the desk's screen sees it first. Runs in the caller's transaction.
/// </summary>
public sealed class CaptureSettlement(IIntegrationStore store, IOnlinePaymentStore online, IClock clock)
{
    public async Task<Settlement> SettleAsync(string branchId, Capture capture, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(capture);

        // One payment produces several events, and the screen may ask at the same moment: take them one after another.
        await online.LockCaptureAsync(branchId, capture.PaymentReference, cancellationToken).ConfigureAwait(false);
        var invoice = await store.LockInvoiceAsync(branchId, capture.InvoiceId ?? string.Empty, capture.InvoiceNumber ?? string.Empty, cancellationToken)
            .ConfigureAwait(false);
        var recorded = await store.RecordedPaymentAsync(branchId, RazorpayWebhook.Provider, capture.PaymentReference, cancellationToken).ConfigureAwait(false);
        if (recorded is not null)
        {
            return new Settlement("duplicate", recorded, invoice?.Id);
        }

        if (invoice is not { Status: "open" or "partially_paid" } || capture.Currency != invoice.Currency || invoice.TotalMinor <= invoice.AllocatedMinor)
        {
            return Settlement.Unmatched;
        }

        var remaining = invoice.TotalMinor - invoice.AllocatedMinor;
        var allocated = Math.Min(capture.AmountMinor, remaining);
        var paymentId = ForgeId.New("pay");
        await store.InsertWebhookPaymentAsync(
            paymentId, ForgeId.New("al"), branchId, invoice, capture.AmountMinor, allocated, RazorpayWebhook.Provider, capture.PaymentReference,
            capture.RecordedBy, clock.GetCurrentInstant(), cancellationToken).ConfigureAwait(false);
        await store.SetInvoiceStatusAsync(invoice.Id, allocated >= remaining ? "paid" : "partially_paid", cancellationToken).ConfigureAwait(false);

        // An event about this payment that named no invoice (payment.captured of a link) may have come first. It is settled
        // now, so it must not stay on the owner's list of payments to look at.
        await online.HealEventsAsync(
            branchId, paymentId, invoice.Id, [.. RazorpayWebhook.CaptureEvents.Select(name => $"{name}:{capture.PaymentReference}")], cancellationToken)
            .ConfigureAwait(false);
        return new Settlement("matched", paymentId, invoice.Id);
    }
}
