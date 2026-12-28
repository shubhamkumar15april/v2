using Forge.Application.Abstractions;
using NodaTime;

namespace Forge.Modules.Integrations.Application;

/// <summary>A row of <c>forge.payment_requests</c>.</summary>
public sealed record PaymentRequestRow(
    string Id, string InvoiceId, long AmountMinor, string Currency, string Status, string? ProviderLinkId, string? PayUrl, string? PaymentId,
    Instant ExpiresAt);

public sealed record NewPaymentRequest(string Id, string BranchId, string InvoiceId, long AmountMinor, string Currency, Instant ExpiresAt, string CreatedBy);

/// <summary>What an online payment may collect on an invoice, read under its lock.</summary>
public sealed record PayableInvoice(string Currency, string Status, long DueMinor, string MemberStatus);

/// <summary>SQL of online-payments.ts: the branch's API keys, payment requests and the settlement of captured payments.</summary>
public interface IOnlinePaymentStore
{
    /// <summary>The enabled connector's key id and encrypted key secret; null while online payments are not connected.</summary>
    Task<(string KeyId, string Ciphertext)?> KeysAsync(string branchId, CancellationToken cancellationToken);

    /// <summary>The invoice's number, or null when it is not one of the branch, or not one of the member's own.</summary>
    Task<string?> InvoiceNumberAsync(string branchId, string invoiceId, bool ownOnly, string? memberId, CancellationToken cancellationToken);

    Task<PayableInvoice?> LockPayableAsync(string branchId, string invoiceId, CancellationToken cancellationToken);

    Task<PaymentRequestRow?> RequestAsync(string branchId, string invoiceId, string requestId, CancellationToken cancellationToken);

    Task<PaymentRequestRow?> WaitingAsync(string branchId, string invoiceId, CancellationToken cancellationToken);

    /// <summary>The invoice behind a request id carried by a webhook.</summary>
    Task<string?> RequestInvoiceAsync(string branchId, string requestId, CancellationToken cancellationToken);

    /// <summary>Waiting requests on void invoices, or for more than is still due.</summary>
    Task<IReadOnlyList<PaymentRequestRow>> SettledElsewhereAsync(string branchId, IReadOnlyCollection<string> invoiceIds, CancellationToken cancellationToken);

    Task<PaymentRequestRow> InsertRequestAsync(NewPaymentRequest request, CancellationToken cancellationToken);

    Task SaveLinkAsync(string requestId, PaymentLink link, CancellationToken cancellationToken);

    /// <summary>True when the provider may be asked about the request now (at most once per interval).</summary>
    Task<bool> ClaimCheckAsync(string requestId, int intervalSeconds, CancellationToken cancellationToken);

    /// <summary>Branches that take online payments and have an open request the job should ask about, in random order.</summary>
    Task<IReadOnlyList<string>> BranchesDueAsync(CancellationToken cancellationToken);

    /// <summary>Claims up to <paramref name="take"/> of those requests, so two runs never ask about the same one.</summary>
    Task<IReadOnlyList<PaymentRequestRow>> ClaimDueAsync(string branchId, int take, CancellationToken cancellationToken);

    Task CloseRequestAsync(string requestId, string status, string? reason, CancellationToken cancellationToken);

    /// <summary><c>finishRequest()</c>: paid or review; a request already paid is left alone.</summary>
    Task FinishRequestAsync(string branchId, string requestId, string status, string providerPaymentId, string? paymentId, CancellationToken cancellationToken);

    /// <summary>Serializes every event and check of one provider payment.</summary>
    Task LockCaptureAsync(string branchId, string providerPaymentId, CancellationToken cancellationToken);

    /// <summary>Marks earlier unmatched events of a payment as settled.</summary>
    Task HealEventsAsync(string branchId, string paymentId, string invoiceId, IReadOnlyCollection<string> eventIds, CancellationToken cancellationToken);

    /// <summary>An unmatched payment found by asking the provider, shown to owners like an unmatched webhook.</summary>
    Task InsertUnmatchedCheckAsync(
        string id, string branchId, string invoiceId, string providerPaymentId, long amountMinor, string currency, string summaryJson, CancellationToken cancellationToken);
}
