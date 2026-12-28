using System.Text.Json;
using NodaTime;

namespace Forge.Modules.Integrations.Application;

public sealed record ProviderItem(
    string Category,
    string Provider,
    string? EndpointUrl,
    string? SecretMask,
    string? KeyId,
    string? KeySecretMask,
    JsonElement Config,
    bool Enabled,
    string? LastVerifiedAt,
    string? LastError,
    int Version,
    string UpdatedAt);

/// <summary>
/// <c>GET /integrations/providers</c>: the connectors with the first page of reminder messages and of payment callbacks.
/// Asked with <c>remindersCursor</c> or <c>eventsCursor</c> it continues that list; the parts not asked for are empty.
/// </summary>
public sealed record ProviderList(
    IReadOnlyList<ProviderItem> Items,
    IReadOnlyList<ReminderItem> Reminders,
    IReadOnlyList<WebhookItem> PaymentEvents,
    string? NextRemindersCursor,
    string? NextEventsCursor);

/// <summary>Keyset of both lists: newest first (created or received), then id.</summary>
public sealed record NewestFirstCursor(string At, string Id);

public sealed record ProviderSaved(ProviderItem Item);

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

public sealed record ReminderQueued(string Id, string Status, bool OptedIn, string Recipient);

public sealed record ReminderDeduplicated(bool Deduplicated, string? IdempotencyKey);

public sealed record ReminderDispatch(int Processed, int Sent, int Retried, int Failed, int Skipped);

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

// Store rows.
public sealed record ProviderRow(
    string Category, string Provider, string? EndpointUrl, string? SecretMask, string ConfigJson, bool Enabled,
    Instant? LastVerifiedAt, string? LastError, int Version, Instant UpdatedAt, string? ApiKeyId, string? ApiKeyMask);

public sealed record ProviderSecretRow(
    string Provider, string? EndpointUrl, string? SecretCiphertext, string? SecretMask, bool Enabled, int Version, string? ApiKeyId,
    string? ApiKeyCiphertext, string? ApiKeyMask);

public sealed record ProviderWrite(
    string BranchId, string Category, string Provider, string? EndpointUrl, string? SecretCiphertext, string? SecretMask,
    string ConfigJson, bool Enabled, int Version, string UpdatedBy, string? ApiKeyId, string? ApiKeyCiphertext, string? ApiKeyMask, bool KeysVerified);

public sealed record ConsentRow(bool SmsOptIn, bool WhatsappOptIn, bool EmailOptIn, string UpdatedSource, Instant UpdatedAt);

public sealed record ReminderWrite(
    string Id, string BranchId, string MemberId, string Channel, string TemplateKey, string Recipient, string PayloadJson,
    string Status, string? LastError, string? IdempotencyKey, string CreatedBy);

public sealed record DueReminder(string Id, string Channel, string TemplateKey, string Recipient, string PayloadJson, int AttemptCount, int MaxAttempts);

public sealed record WebhookEventWrite(
    string Id, string BranchId, string Provider, string ExternalEventId, string EventType, string? InvoiceId, long? AmountMinor,
    string? Currency, string PayloadSummaryJson);

public sealed record WebhookInvoice(string Id, string MemberId, long TotalMinor, long AllocatedMinor, string Currency, string Status);

public interface IIntegrationStore
{
    Task<IReadOnlyList<ProviderRow>> ProvidersAsync(string branchId, CancellationToken cancellationToken);

    Task<ProviderSecretRow?> ProviderAsync(string branchId, string category, bool forUpdate, CancellationToken cancellationToken);

    Task<ProviderRow> UpsertProviderAsync(ProviderWrite write, CancellationToken cancellationToken);

    Task TouchProviderAsync(string branchId, string category, bool clearError, CancellationToken cancellationToken);

    Task<ConsentRow?> ConsentAsync(string branchId, string memberId, CancellationToken cancellationToken);

    Task UpsertConsentAsync(string branchId, string memberId, bool sms, bool whatsapp, bool email, string source, string userId, CancellationToken cancellationToken);

    Task<IReadOnlyList<ReminderItem>> RemindersAsync(string branchId, NewestFirstCursor? after, int take, CancellationToken cancellationToken);

    Task<bool> InsertReminderAsync(ReminderWrite write, CancellationToken cancellationToken);

    /// <summary>Marks due reminders of members who opted out after queueing; returns how many.</summary>
    Task<int> SkipOptedOutRemindersAsync(string branchId, CancellationToken cancellationToken);

    Task ProviderFailedAsync(string branchId, string category, string reason, CancellationToken cancellationToken);

    Task<IReadOnlyList<DueReminder>> DueRemindersAsync(string branchId, int? maxAgeHours, CancellationToken cancellationToken);

    /// <summary>Branches with an enabled messaging gateway and at least one due reminder (the background job's work list).</summary>
    /// <remarks>Only branches inside their own sending hours (messaging config <c>sendFrom</c>/<c>sendTo</c>, branch time).</remarks>
    Task<IReadOnlyList<string>> BranchesWithDueRemindersAsync(int maxAgeHours, CancellationToken cancellationToken);

    Task MarkReminderSentAsync(string id, int attempt, string deliveryId, CancellationToken cancellationToken);

    Task MarkReminderFailedAsync(string id, string status, int attempt, int delaySeconds, string lastError, CancellationToken cancellationToken);

    /// <summary>Gives claimed reminders back untried, due at once.</summary>
    Task ReleaseRemindersAsync(IReadOnlyList<string> ids, CancellationToken cancellationToken);

    Task<bool> InsertWebhookEventAsync(WebhookEventWrite write, CancellationToken cancellationToken);

    Task<WebhookInvoice?> LockInvoiceAsync(string branchId, string invoiceId, string invoiceNumber, CancellationToken cancellationToken);

    /// <summary>The payment already recorded for this provider reference (webhook duplicate guard).</summary>
    Task<string?> RecordedPaymentAsync(string branchId, string method, string externalReference, CancellationToken cancellationToken);

    Task InsertWebhookPaymentAsync(
        string paymentId, string allocationId, string branchId, WebhookInvoice invoice, long amountMinor, long allocatedMinor, string method,
        string? externalReference, string recordedBy, Instant now, CancellationToken cancellationToken);

    Task SetInvoiceStatusAsync(string invoiceId, string status, CancellationToken cancellationToken);

    Task FinishWebhookEventAsync(string id, string? invoiceId, string? paymentId, string status, CancellationToken cancellationToken);

    Task<IReadOnlyList<WebhookItem>> WebhooksAsync(string branchId, NewestFirstCursor? after, int take, CancellationToken cancellationToken);
}
