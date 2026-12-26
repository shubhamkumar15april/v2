using Forge.Application.Abstractions;

namespace Forge.Modules.Integrations.Application;

/// <summary>Port of services/payment-provider.ts.</summary>
public sealed class PaymentKeys(IOnlinePaymentStore store, IProviderConnectivity connectivity) : IPaymentKeys
{
    /// <summary>The key secret is encrypted for this use only: a webhook secret pasted into its column would not decrypt.</summary>
    public static string Aad(string branchId) => $"provider:{branchId}:payment:api";

    public async Task<PaymentGatewayKeys?> ForBranchAsync(string branchId, CancellationToken cancellationToken) =>
        await store.KeysAsync(branchId, cancellationToken).ConfigureAwait(false) is { } stored
            ? new PaymentGatewayKeys(stored.KeyId, connectivity.UnprotectSecret(stored.Ciphertext, Aad(branchId)))
            : null;

    public async Task<bool> AreSetAsync(string branchId, CancellationToken cancellationToken) =>
        await store.KeysAsync(branchId, cancellationToken).ConfigureAwait(false) is not null;
}
