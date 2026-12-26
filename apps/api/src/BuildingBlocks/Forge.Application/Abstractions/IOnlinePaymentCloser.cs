namespace Forge.Application.Abstractions;

/// <summary>
/// Public contract of the Integrations module (<c>stopSettledOnlinePayments()</c> in online-payments.ts): after the desk
/// recorded a payment or voided an invoice, a waiting payment link for more than is still due is stopped, so the member
/// cannot pay twice. Call it after the commit; it never throws because of the provider.
/// </summary>
public interface IOnlinePaymentCloser
{
    Task StopSettledAsync(IReadOnlyCollection<string> invoiceIds, CancellationToken cancellationToken);
}
