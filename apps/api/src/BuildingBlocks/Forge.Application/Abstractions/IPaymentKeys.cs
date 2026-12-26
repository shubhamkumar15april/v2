namespace Forge.Application.Abstractions;

/// <summary>
/// Public contract of the Integrations module (<c>paymentKeys()</c> in services/payment-provider.ts): the API keys of a
/// branch's payment connector, for modules that call <see cref="IPaymentGateway"/> themselves.
/// </summary>
public interface IPaymentKeys
{
    /// <summary>The decrypted keys; null while the connector is off or has none.</summary>
    Task<PaymentGatewayKeys?> ForBranchAsync(string branchId, CancellationToken cancellationToken);

    /// <summary>Whether there are keys, without decrypting them.</summary>
    Task<bool> AreSetAsync(string branchId, CancellationToken cancellationToken);
}
