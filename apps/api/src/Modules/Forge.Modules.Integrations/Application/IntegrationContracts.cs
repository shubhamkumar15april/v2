using System.Text.Json;
using NodaTime;

namespace Forge.Modules.Integrations.Application;

public sealed record ProviderItem(
    string Category,
    string Provider,
    string? EndpointUrl,
    string? SecretMask,
    JsonElement Config,
    bool Enabled,
    string? LastVerifiedAt,
    string? LastError,
    int Version,
    string UpdatedAt);

public sealed record ProviderList(IReadOnlyList<ProviderItem> Items);

public sealed record ProviderSaved(ProviderItem Item);

public sealed record MessagingConsent(bool SmsOptIn, bool WhatsappOptIn, bool EmailOptIn, string UpdatedSource, string? UpdatedAt);

public sealed record MessagingConsentUpdated(string MemberId, bool SmsOptIn, bool WhatsappOptIn, bool EmailOptIn, string UpdatedSource);

public sealed record ReminderItem(
    string Id,
    string MemberId,
    string MemberCode,
    string MemberName,
    string Channel,
    string TemplateKey,
    string Recipient,
    string Status,
    int AttemptCount,
    int MaxAttempts,
    string NextAttemptAt,
    string? ProviderDeliveryId,
    string? LastError,
    string CreatedAt,
    string? SentAt);

public sealed record ReminderList(IReadOnlyList<ReminderItem> Items);

public sealed record ReminderQueued(string Id, string Status, bool OptedIn, string Recipient);

public sealed record ReminderDeduplicated(bool Deduplicated, string? IdempotencyKey);

public sealed record ReminderDispatch(int Processed, int Sent, int Retried, int Failed);

/// <summary>A replayed webhook event (already ingested).</summary>
public sealed record WebhookDuplicate(bool Accepted, bool Duplicate, string ExternalEventId);

/// <summary>A newly ingested webhook event and its reconciliation outcome.</summary>
public sealed record WebhookProcessed(bool Accepted, bool Duplicate, string Id, string Status, string? PaymentId, string? InvoiceId);

public sealed record WebhookItem(
    string Id,
    string Provider,
    string ExternalEventId,
    string EventType,
    bool SignatureVerified,
    string? InvoiceId,
    string? PaymentId,
    long? AmountMinor,
    string? Currency,
    string ReconciliationStatus,
    string ReceivedAt,
    string? ProcessedAt);

public sealed record WebhookList(IReadOnlyList<WebhookItem> Items);

public sealed record AccountingExport(string FileName, IReadOnlyList<IReadOnlyList<object?>> Rows);

// Store rows.
public sealed record ProviderRow(
    string Category, string Provider, string? EndpointUrl, string? SecretMask, string ConfigJson, bool Enabled,
    Instant? LastVerifiedAt, string? LastError, int Version, Instant UpdatedAt);

public sealed record ProviderSecretRow(string Provider, string? EndpointUrl, string? SecretCiphertext, string? SecretMask, bool Enabled, int Version);

public sealed record ProviderWrite(
    string BranchId, string Category, string Provider, string? EndpointUrl, string? SecretCiphertext, string? SecretMask,
    string ConfigJson, bool Enabled, int Version, string UpdatedBy);

public sealed record ConsentRow(bool SmsOptIn, bool WhatsappOptIn, bool EmailOptIn, string UpdatedSource, Instant UpdatedAt);

public sealed record ReminderWrite(
    string Id, string BranchId, string MemberId, string Channel, string TemplateKey, string Recipient, string PayloadJson,
    string Status, string? LastError, string? IdempotencyKey, string CreatedBy);

public sealed record DueReminder(string Id, string Channel, string TemplateKey, string Recipient, string PayloadJson, int AttemptCount, int MaxAttempts);

public sealed record WebhookEventWrite(
    string Id, string BranchId, string Provider, string ExternalEventId, string EventType, string? InvoiceId, long? AmountMinor,
    string? Currency, string PayloadSummaryJson);

public sealed record WebhookInvoice(string Id, string MemberId, long TotalMinor, long AllocatedMinor, string Currency, string Status);

public sealed record JournalEntry(string EntryDate, string EntryType, string Reference, string Party, string AmountMinor, string Currency, string MethodOrCategory);

public interface IIntegrationStore
{
    Task<IReadOnlyList<ProviderRow>> ProvidersAsync(string branchId, CancellationToken cancellationToken);

    Task<ProviderSecretRow?> ProviderAsync(string branchId, string category, bool forUpdate, CancellationToken cancellationToken);

    Task<ProviderRow> UpsertProviderAsync(ProviderWrite write, CancellationToken cancellationToken);

    Task TouchProviderAsync(string branchId, string category, bool clearError, CancellationToken cancellationToken);

    Task<ConsentRow?> ConsentAsync(string branchId, string memberId, CancellationToken cancellationToken);

    Task UpsertConsentAsync(string branchId, string memberId, bool sms, bool whatsapp, bool email, string source, string userId, CancellationToken cancellationToken);

    Task<IReadOnlyList<ReminderItem>> RemindersAsync(string branchId, string? status, string? channel, int limit, CancellationToken cancellationToken);

    Task<bool> InsertReminderAsync(ReminderWrite write, CancellationToken cancellationToken);

    Task<IReadOnlyList<DueReminder>> DueRemindersAsync(string branchId, CancellationToken cancellationToken);

    /// <summary>Branches with an enabled messaging gateway and at least one due reminder (the background job's work list).</summary>
    Task<IReadOnlyList<string>> BranchesWithDueRemindersAsync(CancellationToken cancellationToken);

    Task MarkReminderSentAsync(string id, int attempt, string deliveryId, CancellationToken cancellationToken);

    Task MarkReminderFailedAsync(string id, string status, int attempt, int delaySeconds, string lastError, CancellationToken cancellationToken);

    Task<bool> InsertWebhookEventAsync(WebhookEventWrite write, CancellationToken cancellationToken);

    Task<WebhookInvoice?> LockInvoiceAsync(string branchId, string invoiceId, string invoiceNumber, CancellationToken cancellationToken);

    /// <summary>The payment already recorded for this provider reference (webhook duplicate guard).</summary>
    Task<string?> RecordedPaymentAsync(string branchId, string method, string externalReference, CancellationToken cancellationToken);

    Task InsertWebhookPaymentAsync(
        string paymentId, string allocationId, string branchId, WebhookInvoice invoice, long amountMinor, long allocatedMinor, string method,
        string? externalReference, string recordedBy, Instant now, CancellationToken cancellationToken);

    Task SetInvoiceStatusAsync(string invoiceId, string status, CancellationToken cancellationToken);

    Task FinishWebhookEventAsync(string id, string? invoiceId, string? paymentId, string status, CancellationToken cancellationToken);

    Task<IReadOnlyList<WebhookItem>> WebhooksAsync(string branchId, string? status, int limit, CancellationToken cancellationToken);

    Task<IReadOnlyList<JournalEntry>> JournalAsync(string branchId, string fromDay, string toDay, string timeZone, CancellationToken cancellationToken);
}
