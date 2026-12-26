using System.Text.Json;
using System.Text.RegularExpressions;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Integrations.Application;

/// <summary>
/// <c>parseRazorpayWebhook()</c> (integrations.ts): reads <c>{event, payload:{payment|order|payment_link:{entity}}}</c>.
/// The event id is derived from the signed body (event + entity id), never from the unsigned <c>X-Razorpay-Event-Id</c>
/// header. Invoice reference: notes.forge_invoice_id, then notes.forge_invoice_number, order.receipt,
/// payment_link.reference_id. <see cref="RequestId"/> is the Forge payment request behind a link Forge made.
/// A refund event is about the refund, not the payment it also carries: one payment can have several refunds, and each must
/// be read once and be found again by its own id.
/// </summary>
public sealed partial record RazorpayWebhook(
    string Event,
    string ExternalEventId,
    string? PaymentReference,
    string? PaymentStatus,
    long? AmountMinor,
    string? Currency,
    string? InvoiceId,
    string? InvoiceNumber,
    string? RequestId,
    ProviderRefund? Refund)
{
    public const string Provider = "razorpay";

    /// <summary>Razorpay events that mean money was captured; anything else is recorded as unmatched.</summary>
    public static readonly IReadOnlySet<string> CaptureEvents = new HashSet<string>(StringComparer.Ordinal)
    {
        "payment.captured", "order.paid", "payment_link.paid",
    };

    public bool IsCapture => CaptureEvents.Contains(Event) && PaymentStatus == "captured";

    public static RazorpayWebhook Parse(JsonElement parsed)
    {
        var eventName = Input.RequiredString(Input.Get(parsed, "event"), "event", 64);
        var payload = Input.Get(parsed, "payload");
        var payment = EntityOf(payload, "payment");
        var order = EntityOf(payload, "order");
        var link = EntityOf(payload, "payment_link");
        var paymentReference = Text(payment, "id", 64);
        var refund = eventName.StartsWith("refund.", StringComparison.Ordinal) ? ProviderRefund.Read(EntityOf(payload, "refund")) : null;
        var entityId = refund?.Id ?? paymentReference ?? Text(order, "id", 64) ?? Text(link, "id", 64)
            ?? throw Problem.Invalid("Webhook payload has no payment, order or payment link entity.");
        var amount = refund?.AmountMinor;
        if (refund is null && payment is { } p && p.TryGetProperty("amount", out var rawAmount) && rawAmount.ValueKind == JsonValueKind.Number
            && IntegrationInput.IsSafePositiveInteger(rawAmount.GetDouble()))
        {
            amount = (long)rawAmount.GetDouble();
        }

        var currency = Text(payment, "currency", 3)?.ToUpperInvariant();
        var notes = new Dictionary<string, JsonElement>(StringComparer.Ordinal);
        foreach (var source in new[] { order, link, payment })
        {
            if (source is { } s && s.TryGetProperty("notes", out var n) && n.ValueKind == JsonValueKind.Object)
            {
                foreach (var property in n.EnumerateObject())
                {
                    notes[property.Name] = property.Value;
                }
            }
        }

        return new RazorpayWebhook(
            eventName,
            $"{eventName}:{entityId}",
            paymentReference,
            Text(payment, "status", 32),
            amount,
            currency is not null && CurrencyPattern().IsMatch(currency) ? currency : null,
            Note(notes, "forge_invoice_id"),
            Note(notes, "forge_invoice_number") ?? Text(order, "receipt", 64) ?? Text(link, "reference_id", 64),
            new[] { Text(link, "reference_id", 64), Text(order, "receipt", 64) }.FirstOrDefault(r => r?.StartsWith("opr_", StringComparison.Ordinal) == true),
            refund);
    }

    private static JsonElement? EntityOf(JsonElement? payload, string key) =>
        payload is { ValueKind: JsonValueKind.Object } p
        && p.TryGetProperty(key, out var wrapper) && wrapper.ValueKind == JsonValueKind.Object
        && wrapper.TryGetProperty("entity", out var inner) && inner.ValueKind == JsonValueKind.Object
            ? inner
            : null;

    private static string? Text(JsonElement? source, string property, int max) =>
        source is { } s && s.TryGetProperty(property, out var value) ? Clean(value, max) : null;

    private static string? Note(Dictionary<string, JsonElement> notes, string key) =>
        notes.TryGetValue(key, out var value) ? Clean(value, 64) : null;

    private static string? Clean(JsonElement value, int max)
    {
        if (value.ValueKind != JsonValueKind.String)
        {
            return null;
        }

        var trimmed = Input.JsTrim(value.GetString()!);
        return trimmed.Length > 0 && trimmed.Length <= max ? trimmed : null;
    }

    [GeneratedRegex("^[A-Z]{3}$")]
    private static partial Regex CurrencyPattern();
}
