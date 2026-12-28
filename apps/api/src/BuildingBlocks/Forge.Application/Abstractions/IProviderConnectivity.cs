namespace Forge.Application.Abstractions;

/// <summary>A signed POST to a branch's messaging relay (dispatchDueReminders() in integrations.ts).</summary>
public sealed record MessagingDelivery(string EndpointUrl, string Provider, string Secret, string Body, string Timestamp);

/// <summary>
/// Connector secrets, endpoint validation and the messaging relay used by the Integrations module (ports of
/// platform/provider-crypto.ts and platform/outbound-security.ts). Every call to a configured host goes through the
/// SSRF guard.
/// </summary>
public interface IProviderConnectivity
{
    /// <summary><c>encryptProviderSecret()</c>: the <c>frg_bio2</c> envelope bound to <paramref name="aad"/>.</summary>
    string ProtectSecret(string plaintext, string aad);

    /// <summary><c>decryptProviderSecret()</c>.</summary>
    string UnprotectSecret(string ciphertext, string aad);

    /// <summary><c>maskProviderSecret()</c>.</summary>
    string MaskSecret(string plaintext);

    /// <summary><c>normalizeProviderEndpointUrl()</c>: HTTPS only, no credentials/query/fragment, no private hosts.</summary>
    string NormalizeEndpoint(string rawUrl);

    /// <summary><c>assertStrongConnectorSecret()</c>.</summary>
    string AssertStrongSecret(string secret, int minLength, string label);

    /// <summary><c>redactUpstreamMessage()</c>.</summary>
    string Redact(string raw, IEnumerable<string> secrets);

    /// <summary><c>assertSafeOutboundTarget(url, false)</c>: rejects hosts that resolve to private addresses.</summary>
    Task AssertSafeTargetAsync(string url, CancellationToken cancellationToken);

    /// <summary>
    /// Sends one reminder: HMAC-SHA256 <c>X-Forge-Signature</c> over <c>{timestamp}.{body}</c>, bearer secret, 8 s
    /// timeout, 64 KB response cap. Returns the relay's <c>deliveryId</c> (or <c>id</c>) when it gave one; throws
    /// <see cref="MessagingDeliveryException"/> when the attempt failed.
    /// </summary>
    Task<string?> DeliverAsync(MessagingDelivery delivery, CancellationToken cancellationToken);
}

/// <summary>
/// A failed relay attempt; the message is stored (redacted) on the reminder job. An inner exception means the relay could not
/// be reached; without one it answered and refused.
/// </summary>
public sealed class MessagingDeliveryException : Exception
{
    public MessagingDeliveryException()
    {
    }

    public MessagingDeliveryException(string message)
        : base(message)
    {
    }

    public MessagingDeliveryException(string message, Exception innerException)
        : base(message, innerException)
    {
    }
}
