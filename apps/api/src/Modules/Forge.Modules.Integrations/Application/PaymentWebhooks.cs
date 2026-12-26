using System.Text.Encodings.Web;
using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Integrations.Domain;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Integrations.Application;

/// <summary>POST /webhooks/payments/{branchId} (public, signature-authenticated).</summary>
public sealed class PaymentWebhooks(
    IRequestThrottle throttle,
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    IProviderConnectivity connectivity,
    IIntegrationStore store,
    IOnlinePaymentStore online,
    CaptureSettlement settlement,
    IProviderRefundSettlement refunds)
{
    private static readonly JsonSerializerOptions SummaryOptions = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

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
        var externalRef = hook.Refund?.Id ?? hook.PaymentReference;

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

                var result = Settlement.Unmatched;
                if (hook.IsCapture && externalRef is not null && amountMinor is { } paid && currency is not null)
                {
                    // A link Forge made carries its request id; that finds the invoice even when an event leaves the notes out.
                    var requestInvoiceId = hook.RequestId is null
                        ? null
                        : await online.RequestInvoiceAsync(branchId, hook.RequestId, ct).ConfigureAwait(false);
                    result = await settlement.SettleAsync(
                        branchId,
                        new Capture(requestInvoiceId ?? invoiceId, invoiceNumber, externalRef, paid, currency, $"webhook:{connector.Provider}"),
                        ct).ConfigureAwait(false);
                    if (requestInvoiceId is not null)
                    {
                        await online.FinishRequestAsync(branchId, hook.RequestId!, result.RequestStatus, externalRef, result.PaymentId, ct).ConfigureAwait(false);
                    }
                }
                else if (hook.Refund is { } refund)
                {
                    result = await SettleRefundAsync(branchId, refund, hook.PaymentReference, ct).ConfigureAwait(false);
                }

                var (status, paymentId, matchedInvoiceId) = result;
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

    /// <summary>A refund Forge asked for is recorded. One made at Razorpay itself cannot say which invoice it is for: an owner looks.</summary>
    private async Task<Settlement> SettleRefundAsync(string branchId, ProviderRefund refund, string? paymentReference, CancellationToken cancellationToken)
    {
        if (refund.RequestId is { } requestId)
        {
            var settled = await refunds.SettleAsync(branchId, requestId, refund, "webhook", cancellationToken).ConfigureAwait(false);
            if (settled.PaymentId is not null)
            {
                return new Settlement(settled.Status, settled.PaymentId, null);
            }
        }

        var paymentId = paymentReference is null
            ? null
            : await store.RecordedPaymentAsync(branchId, RazorpayWebhook.Provider, paymentReference, cancellationToken).ConfigureAwait(false);
        return new Settlement("unmatched", paymentId, null);
    }

    /// <summary>Counts the failure per address and globally (either may answer 429), then 401.</summary>
    private async Task<ForgeProblemException> RejectAsync(string branchId, CancellationToken cancellationToken)
    {
        await throttle.HitAsync("webhook_fail", branchId, 10, ThrottleScope.Ip, cancellationToken).ConfigureAwait(false);
        await throttle.HitAsync("webhook_fail", branchId, 10, ThrottleScope.Global, cancellationToken).ConfigureAwait(false);
        return new ForgeProblemException(401, "invalid-webhook-signature", "Webhook authentication failed.");
    }
}
