using System.Text.Encodings.Web;
using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Integrations.Domain;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Integrations.Application;

/// <summary>POST /webhooks/payments/{branchId} (public, signature-authenticated) and GET /integrations/payments/webhooks.</summary>
public sealed class PaymentWebhooks(
    IBranchDirectory branches,
    IRequestThrottle throttle,
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    IProviderConnectivity connectivity,
    IIntegrationStore store,
    IClock clock)
{
    private static readonly JsonSerializerOptions SummaryOptions = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    public async Task<WebhookList> ListAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("status", "limit");
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var status = IntegrationInput.OptionalQuery(query.Get("status"), "status", 32);
        var limit = Input.Limit(query.Get("limit"), 100, 100);
        return new WebhookList(await store.WebhooksAsync(branch.Id, status, limit, cancellationToken).ConfigureAwait(false));
    }

    /// <summary>Returns <see cref="WebhookDuplicate"/> or <see cref="WebhookProcessed"/>.</summary>
    public async Task<object> ReceiveAsync(
        string branchIdParam,
        Func<CancellationToken, Task<string>> readBody,
        Func<string, string?> header,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(readBody);
        ArgumentNullException.ThrowIfNull(header);
        var branchId = Input.RequiredString(IntegrationInput.Element(branchIdParam), "branchId", 64);
        var rawBody = await readBody(cancellationToken).ConfigureAwait(false);
        if (rawBody.Length == 0)
        {
            throw Problem.Invalid("Webhook payload is missing.");
        }

        var connector = await store.ProviderAsync(branchId, "payment", forUpdate: false, cancellationToken).ConfigureAwait(false);
        if (connector is not { Enabled: true, SecretCiphertext: { } ciphertext, Provider: RazorpayWebhook.Provider })
        {
            throw await RejectAsync(branchId, cancellationToken).ConfigureAwait(false);
        }

        var secret = connectivity.UnprotectSecret(ciphertext, $"provider:{branchId}:payment");
        if (!WebhookSignature.VerifyRazorpay(rawBody, header(WebhookSignature.RazorpayHeader), secret))
        {
            throw await RejectAsync(branchId, cancellationToken).ConfigureAwait(false);
        }

        JsonElement parsed;
        try
        {
            using var document = JsonDocument.Parse(rawBody);
            parsed = document.RootElement.Clone();
        }
        catch (JsonException)
        {
            throw Problem.Invalid("Webhook body must be valid JSON.");
        }

        if (parsed.ValueKind != JsonValueKind.Object)
        {
            throw Problem.Invalid("Webhook body must be a JSON object.");
        }

        var hook = RazorpayWebhook.Parse(parsed);
        var externalEventId = hook.ExternalEventId;
        var eventType = hook.Event;
        var invoiceNumber = hook.InvoiceNumber;
        var invoiceId = hook.InvoiceId;
        var amountMinor = hook.AmountMinor;
        var currency = hook.Currency;
        var externalRef = hook.PaymentReference;

        return await unitOfWork.InTransactionAsync<object>(
            async ct =>
            {
                var webhookId = ForgeId.New("pwh");
                var summary = JsonSerializer.Serialize(
                    new Dictionary<string, string?>
                    {
                        ["eventType"] = eventType,
                        ["invoiceNumber"] = invoiceNumber,
                        ["invoiceId"] = invoiceId,
                        ["externalRef"] = externalRef,
                    },
                    SummaryOptions);
                var inserted = await store.InsertWebhookEventAsync(
                    new WebhookEventWrite(webhookId, branchId, connector.Provider, externalEventId, eventType, invoiceId, amountMinor, currency, summary),
                    ct).ConfigureAwait(false);
                if (!inserted)
                {
                    return new WebhookDuplicate(true, true, externalEventId);
                }

                string? matchedInvoiceId = null;
                string? paymentId = null;
                var status = "unmatched";
                if (hook.IsCapture && externalRef is not null && amountMinor is { } paid && currency is not null
                    && (invoiceId is not null || invoiceNumber is not null))
                {
                    var invoice = await store.LockInvoiceAsync(branchId, invoiceId ?? string.Empty, invoiceNumber ?? string.Empty, ct).ConfigureAwait(false);

                    // payment.captured and order.paid both carry the same payment: the invoice lock serializes them, so
                    // the second sees the first's row and records a duplicate instead of a second payment.
                    var recorded = invoice is null
                        ? null
                        : await store.RecordedPaymentAsync(branchId, RazorpayWebhook.Provider, externalRef, ct).ConfigureAwait(false);
                    if (recorded is not null)
                    {
                        paymentId = recorded;
                        matchedInvoiceId = invoice!.Id;
                        status = "duplicate";
                    }
                    else if (invoice is { Status: "open" or "partially_paid" } && currency == invoice.Currency)
                    {
                        var remaining = invoice.TotalMinor - invoice.AllocatedMinor;
                        var allocated = Math.Min(paid, remaining);
                        if (remaining > 0 && allocated > 0)
                        {
                            matchedInvoiceId = invoice.Id;
                            paymentId = ForgeId.New("pay");
                            var recordedBy = $"webhook:{connector.Provider}";
                            await store.InsertWebhookPaymentAsync(
                                paymentId,
                                ForgeId.New("al"),
                                branchId,
                                invoice,
                                paid,
                                allocated,
                                RazorpayWebhook.Provider,
                                externalRef,
                                recordedBy,
                                clock.GetCurrentInstant(),
                                ct).ConfigureAwait(false);
                            var nextStatus = invoice.AllocatedMinor + allocated >= invoice.TotalMinor ? "paid" : "partially_paid";
                            await store.SetInvoiceStatusAsync(invoice.Id, nextStatus, ct).ConfigureAwait(false);
                            status = "matched";
                        }
                    }
                }

                await store.FinishWebhookEventAsync(webhookId, matchedInvoiceId, paymentId, status, ct).ConfigureAwait(false);
                await store.TouchProviderAsync(branchId, "payment", clearError: true, ct).ConfigureAwait(false);
                await audit.WriteAsync(
                    "payment.webhook_ingested",
                    "payment_webhook_event",
                    webhookId,
                    new Dictionary<string, object?>
                    {
                        ["provider"] = connector.Provider,
                        ["externalEventId"] = externalEventId,
                        ["status"] = status,
                        ["paymentId"] = paymentId,
                    },
                    new AuditActor($"webhook:{connector.Provider}", "owner", branchId),
                    ct).ConfigureAwait(false);
                return new WebhookProcessed(true, false, webhookId, status, paymentId, matchedInvoiceId);
            },
            cancellationToken).ConfigureAwait(false);
    }

    /// <summary>Counts the failure per address and globally (either may answer 429), then 401.</summary>
    private async Task<ForgeProblemException> RejectAsync(string branchId, CancellationToken cancellationToken)
    {
        await throttle.HitAsync("webhook_fail", branchId, 10, ThrottleScope.Ip, cancellationToken).ConfigureAwait(false);
        await throttle.HitAsync("webhook_fail", branchId, 10, ThrottleScope.Global, cancellationToken).ConfigureAwait(false);
        return new ForgeProblemException(401, "invalid-webhook-signature", "Webhook authentication failed.");
    }
}
