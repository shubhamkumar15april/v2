using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Integrations.Application;

/// <summary>GET /integrations/providers and PUT /integrations/providers/{category} (integrations.ts).</summary>
public sealed class Providers(
    ICurrentSession currentSession,
    IBranchDirectory branches,
    IRequestThrottle throttle,
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    IProviderConnectivity connectivity,
    IIntegrationStore store,
    IOwnerStepUp stepUp)
{
    public static readonly string[] Categories = ["payment", "messaging", "accounting"];

    public async Task<ProviderList> ListAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow();
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var rows = await store.ProvidersAsync(branch.Id, cancellationToken).ConfigureAwait(false);
        return new ProviderList([.. rows.Select(Project)]);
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

        return await unitOfWork.InTransactionAsync(
            async ct =>
            {
                var existing = await store.ProviderAsync(branch.Id, category, forUpdate: true, ct).ConfigureAwait(false);
                if (category is "payment" or "messaging" && enabled && secret is null && existing?.SecretCiphertext is null)
                {
                    throw Problem.Invalid($"A webhook/API signing secret is required to enable {category} integration.");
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
                        actor.UserId),
                    ct).ConfigureAwait(false);
                await audit.WriteAsync(
                    "integration.provider_updated",
                    "branch",
                    branch.Id,
                    new Dictionary<string, object?>
                    {
                        ["category"] = category,
                        ["provider"] = provider,
                        ["enabled"] = enabled,
                        ["secretRotated"] = rawSecret is not null,
                    },
                    cancellationToken: ct).ConfigureAwait(false);
                return new ProviderSaved(Project(saved));
            },
            cancellationToken).ConfigureAwait(false);
    }

    private static ProviderItem Project(ProviderRow row)
    {
        using var config = JsonDocument.Parse(row.ConfigJson);
        return new ProviderItem(
            row.Category,
            row.Provider,
            row.EndpointUrl,
            row.SecretMask,
            config.RootElement.Clone(),
            row.Enabled,
            JsTimestamp.Format(row.LastVerifiedAt),
            row.LastError,
            row.Version,
            JsTimestamp.Format(row.UpdatedAt));
    }
}
