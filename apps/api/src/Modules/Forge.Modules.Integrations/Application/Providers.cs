using System.Text.Json;
using System.Text.RegularExpressions;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Integrations.Application;

/// <summary>GET /integrations/providers and PUT /integrations/providers/{category} (integrations.ts).</summary>
public sealed partial class Providers(
    ICurrentSession currentSession,
    IBranchDirectory branches,
    IRequestThrottle throttle,
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    IProviderConnectivity connectivity,
    IKeysetCursorCodec cursors,
    IIntegrationStore store,
    IOwnerStepUp stepUp,
    IPaymentGateway gateway)
{
    public static readonly string[] Categories = ["payment", "messaging"];

    public async Task<ProviderList> ListAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("remindersCursor", "eventsCursor", "limit");
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var pageSize = Input.Limit(query.Get("limit"));
        var remindersKey = cursors.FilterKey("reminders");
        var eventsKey = cursors.FilterKey("payment-events");
        var afterReminder = cursors.Decode<NewestFirstCursor>(query.Get("remindersCursor"), remindersKey);
        var afterEvent = cursors.Decode<NewestFirstCursor>(query.Get("eventsCursor"), eventsKey);
        var firstPage = afterReminder is null && afterEvent is null;
        var rows = firstPage ? await store.ProvidersAsync(branch.Id, cancellationToken).ConfigureAwait(false) : [];
        var reminders = firstPage || afterReminder is not null
            ? await store.RemindersAsync(branch.Id, afterReminder, pageSize + 1, cancellationToken).ConfigureAwait(false)
            : [];
        var events = firstPage || afterEvent is not null
            ? await store.WebhooksAsync(branch.Id, afterEvent, pageSize + 1, cancellationToken).ConfigureAwait(false)
            : [];
        var reminderPage = cursors.Finalize(reminders.ToList(), pageSize, remindersKey, row => new NewestFirstCursor(row.CreatedAt, row.Id));
        var eventPage = cursors.Finalize(events.ToList(), pageSize, eventsKey, row => new NewestFirstCursor(row.ReceivedAt, row.Id));
        return new ProviderList([.. rows.Select(Project)], reminderPage.Items, eventPage.Items, reminderPage.NextCursor, eventPage.NextCursor);
    }

    public async Task<ProviderSaved> UpsertAsync(string categoryParam, JsonElement input, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        await throttle.HitAsync("provider-config-write", branch.Id, 10, ThrottleScope.Global, cancellationToken).ConfigureAwait(false);
        var category = Input.Choice(IntegrationInput.Element(categoryParam), "category", Categories);
        var provider = Input.RequiredString(Input.Get(input, "provider"), "provider", 64);
        if (category == "payment" && provider != RazorpayWebhook.Provider)
        {
            throw Problem.Invalid("Only razorpay is supported for payment integration.");
        }

        var enabled = Input.Get(input, "enabled") is { ValueKind: JsonValueKind.True };
        var rawEndpoint = Input.Optional(Input.Get(input, "endpointUrl"), "endpointUrl", 500);
        var endpointUrl = rawEndpoint is null ? null : connectivity.NormalizeEndpoint(rawEndpoint);
        var rawSecret = Input.Optional(Input.Get(input, "secret"), "secret", 400);
        var config = Input.Get(input, "config");
        var configJson = Input.IsNullish(config) ? "{}" : Input.RequireObject(config!.Value).GetRawText();

        if (category == "messaging")
        {
            CheckSendingHours(config);
        }

        var newKeys = category == "payment" ? ApiKeys(input) : null;
        if (category == "messaging" && enabled && endpointUrl is null)
        {
            throw Problem.Invalid("An HTTPS messaging relay/gateway endpointUrl is required when enabling messaging.");
        }

        var secret = rawSecret is null ? null : connectivity.AssertStrongSecret(rawSecret, 24, $"{category} signing / API secret");

        // The payment connector decides which webhooks can settle invoices: changing it needs Owner step-up.
        if (category == "payment")
        {
            await stepUp.VerifyAsync(input, "provider.payment.update", cancellationToken).ConfigureAwait(false);
        }

        // Wrong keys are refused here, not discovered at the desk with a member waiting to pay.
        if (newKeys is not null)
        {
            await gateway.VerifyKeysAsync(newKeys, cancellationToken).ConfigureAwait(false);
        }

        return await unitOfWork.InTransactionAsync(
            async ct =>
            {
                var existing = await store.ProviderAsync(branch.Id, category, forUpdate: true, ct).ConfigureAwait(false);
                if (category is "payment" or "messaging" && enabled && secret is null && existing?.SecretCiphertext is null
                    && newKeys is null && existing?.ApiKeyCiphertext is null)
                {
                    throw Problem.Invalid($"A webhook/API signing secret is required to enable {category} integration.");
                }

                // The gateway receives the secret with every message, so a stored one never follows the address to another host.
                if (category == "messaging" && endpointUrl is not null && secret is null && existing?.SecretCiphertext is not null
                    && !SameOrigin(existing.EndpointUrl, endpointUrl))
                {
                    throw Problem.Invalid("Enter the API secret again when you change the gateway address.");
                }

                var aad = $"provider:{branch.Id}:{category}";
                var saved = await store.UpsertProviderAsync(
                    new ProviderWrite(
                        branch.Id,
                        category,
                        provider,
                        endpointUrl,
                        secret is null ? existing?.SecretCiphertext : connectivity.ProtectSecret(secret, aad),
                        secret is null ? existing?.SecretMask : connectivity.MaskSecret(secret),
                        configJson,
                        enabled,
                        (existing?.Version ?? 0) + 1,
                        actor.UserId,
                        newKeys is null ? existing?.ApiKeyId : newKeys.KeyId,
                        newKeys is null ? existing?.ApiKeyCiphertext : connectivity.ProtectSecret(newKeys.KeySecret, PaymentKeys.Aad(branch.Id)),
                        newKeys is null ? existing?.ApiKeyMask : connectivity.MaskSecret(newKeys.KeySecret),
                        newKeys is not null),
                    ct).ConfigureAwait(false);
                var details = new Dictionary<string, object?>
                {
                    ["category"] = category,
                    ["provider"] = provider,
                    ["enabled"] = enabled,
                    ["secretRotated"] = rawSecret is not null,
                };
                if (category == "payment")
                {
                    details["keysRotated"] = newKeys is not null;
                }

                await audit.WriteAsync(
                    "integration.provider_updated",
                    "branch",
                    branch.Id,
                    details,
                    cancellationToken: ct).ConfigureAwait(false);
                return new ProviderSaved(Project(saved));
            },
            cancellationToken).ConfigureAwait(false);
    }

    /// <summary>
    /// Messaging <c>config.sendFrom</c>/<c>config.sendTo</c> ("HH:MM", branch time): when the scheduled job may send.
    /// Neither means any time; a start after the end runs past midnight.
    /// </summary>
    private static void CheckSendingHours(JsonElement? config)
    {
        if (Input.IsNullish(config))
        {
            return;
        }

        var from = Input.Get(config!.Value, "sendFrom");
        var to = Input.Get(config.Value, "sendTo");
        if (Input.IsNullish(from) && Input.IsNullish(to))
        {
            return;
        }

        if (from is not { ValueKind: JsonValueKind.String } start || to is not { ValueKind: JsonValueKind.String } end)
        {
            throw Problem.Invalid("Enter both a start and an end time.");
        }

        if (!TimeOfDay().IsMatch(start.GetString()!) || !TimeOfDay().IsMatch(end.GetString()!))
        {
            throw Problem.Invalid("Enter sending times as HH:MM, such as 09:00.");
        }

        if (start.GetString() == end.GetString())
        {
            throw Problem.Invalid("The start and end of the sending hours must differ.");
        }
    }

    [GeneratedRegex(@"^(?:[01][0-9]|2[0-3]):[0-5][0-9]\z", RegexOptions.CultureInvariant)]
    private static partial Regex TimeOfDay();

    private static bool SameOrigin(string? stored, string chosen) =>
        stored is not null && Uri.Compare(
            new Uri(stored), new Uri(chosen), UriComponents.SchemeAndServer, UriFormat.Unescaped, StringComparison.OrdinalIgnoreCase) == 0;

    /// <summary>The Razorpay API keys in a PUT body; null when they are left out, which keeps the stored ones.</summary>
    private PaymentGatewayKeys? ApiKeys(JsonElement input)
    {
        var keyId = Input.Optional(Input.Get(input, "keyId"), "keyId", 64);
        var keySecret = Input.Optional(Input.Get(input, "keySecret"), "keySecret", 128);
        if (keyId is null && keySecret is null)
        {
            return null;
        }

        if (keyId is null || !KeyIdPattern().IsMatch(keyId))
        {
            throw Problem.Invalid("Enter the Razorpay Key ID. It starts with rzp_live_ or rzp_test_.");
        }

        return keySecret is null
            ? throw Problem.Invalid("Enter the Razorpay Key Secret that belongs to this Key ID.")
            : new PaymentGatewayKeys(keyId, connectivity.AssertStrongSecret(keySecret, 16, "Razorpay Key Secret"));
    }

    [GeneratedRegex(@"^rzp_[a-z]+_[A-Za-z0-9]{6,48}\z")]
    private static partial Regex KeyIdPattern();

    private static ProviderItem Project(ProviderRow row)
    {
        using var config = JsonDocument.Parse(row.ConfigJson);
        return new ProviderItem(
            row.Category,
            row.Provider,
            row.EndpointUrl,
            row.SecretMask,
            row.ApiKeyId,
            row.ApiKeyMask,
            config.RootElement.Clone(),
            row.Enabled,
            JsTimestamp.Format(row.LastVerifiedAt),
            row.LastError,
            row.Version,
            JsTimestamp.Format(row.UpdatedAt));
    }
}
