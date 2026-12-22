using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Infrastructure.Crypto;
using Forge.SharedKernel.Problems;

namespace Forge.Infrastructure.Outbound;

/// <summary>Port of provider-crypto.ts and the messaging relay call in integrations.ts.</summary>
internal sealed class ProviderConnectivity(ConnectorSecretProtector secrets, IHttpClientFactory httpClientFactory) : IProviderConnectivity
{
    private const int MaxResponseBytes = 65_536;

    public string ProtectSecret(string plaintext, string aad) => secrets.Protect(plaintext, aad);

    public string UnprotectSecret(string ciphertext, string aad) => secrets.Unprotect(ciphertext, aad);

    public string MaskSecret(string plaintext) => ConnectorSecretProtector.Mask(plaintext);

    public string AssertStrongSecret(string secret, int minLength, string label) => OutboundGuard.AssertStrongSecret(secret, minLength, label);

    public string Redact(string raw, IEnumerable<string> secrets) => OutboundGuard.Redact(raw, secrets);

    public string NormalizeEndpoint(string rawUrl)
    {
        ArgumentNullException.ThrowIfNull(rawUrl);
        if (!Uri.TryCreate(rawUrl.Trim(), UriKind.Absolute, out var parsed))
        {
            throw Problem.Invalid("Enter a valid HTTPS endpoint URL for the external provider.");
        }

        if (parsed.Scheme != "https")
        {
            throw Problem.Invalid("External provider endpoints must use HTTPS.");
        }

        if (parsed.UserInfo.Length > 0 || parsed.Query.Length > 0 || parsed.Fragment.Length > 0)
        {
            throw Problem.Invalid("Provider endpoint URL must not contain embedded credentials, query strings, or fragments.");
        }

        var host = parsed.Host.TrimStart('[').TrimEnd(']').ToLowerInvariant();
        if (host is "localhost" or "metadata" or "metadata.google.internal"
            || host.EndsWith(".local", StringComparison.Ordinal)
            || host.EndsWith(".internal", StringComparison.Ordinal)
            || host.EndsWith(".arpa", StringComparison.Ordinal)
            || host.EndsWith(".nip.io", StringComparison.Ordinal)
            || host.EndsWith(".sslip.io", StringComparison.Ordinal)
            || OutboundGuard.IsNonPublicIp(host))
        {
            throw Problem.Invalid("Blocked private, loopback, or metadata host in provider endpoint URL.");
        }

        return parsed.GetLeftPart(UriPartial.Authority) + parsed.AbsolutePath.TrimEnd('/');
    }

    public async Task AssertSafeTargetAsync(string url, CancellationToken cancellationToken) =>
        await OutboundGuard.AssertSafeTargetAsync(new Uri(url), allowPrivateLan: false, cancellationToken).ConfigureAwait(false);

    public async Task<string?> DeliverAsync(MessagingDelivery delivery, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(delivery);
        var signature = Convert.ToHexStringLower(
            HMACSHA256.HashData(Encoding.UTF8.GetBytes(delivery.Secret), Encoding.UTF8.GetBytes($"{delivery.Timestamp}.{delivery.Body}")));
        using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(delivery.EndpointUrl))
        {
            Content = new StringContent(delivery.Body, Encoding.UTF8, "application/json"),
        };
        request.Headers.Accept.ParseAdd("application/json");
        request.Headers.TryAddWithoutValidation("X-Forge-Provider", delivery.Provider);
        request.Headers.TryAddWithoutValidation("X-Forge-Timestamp", delivery.Timestamp);
        request.Headers.TryAddWithoutValidation("X-Forge-Signature", $"sha256={signature}");
        request.Headers.TryAddWithoutValidation("Authorization", $"Bearer {delivery.Secret}");
        request.Options.Set(OutboundHttp.AllowPrivateLan, false);

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(8));
        HttpResponseMessage response;
        try
        {
            response = await httpClientFactory.CreateClient(OutboundHttp.ClientName).SendAsync(request, timeout.Token).ConfigureAwait(false);
        }
        catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException && !cancellationToken.IsCancellationRequested)
        {
            throw new MessagingDeliveryException("Delivery attempt failed.", ex);
        }

        using (response)
        {
            JsonElement body = default;
            try
            {
                body = await OutboundHttp.ReadBoundedJsonAsync(response, MaxResponseBytes, timeout.Token).ConfigureAwait(false);
            }
            catch (Exception ex) when (ex is JsonException or ForgeProblemException or HttpRequestException
                or OperationCanceledException && !cancellationToken.IsCancellationRequested)
            {
                // A missing or unreadable body is treated as {} (the BFF's .catch(() => ({}))).
            }

            if (!response.IsSuccessStatusCode)
            {
                var message = Text(body, "message");
                throw new MessagingDeliveryException(
                    string.IsNullOrEmpty(message) ? $"Gateway returned HTTP {((int)response.StatusCode).ToString(CultureInfo.InvariantCulture)}" : message);
            }

            return Text(body, "deliveryId") ?? Text(body, "id");
        }
    }

    /// <summary>A JavaScript <c>String(body[name])</c> for string and number values; null when absent or JSON null.</summary>
    private static string? Text(JsonElement body, string name) =>
        body.ValueKind == JsonValueKind.Object && body.TryGetProperty(name, out var value)
            ? value.ValueKind switch
            {
                JsonValueKind.String => value.GetString(),
                JsonValueKind.Number or JsonValueKind.True or JsonValueKind.False => value.GetRawText(),
                _ => null,
            }
            : null;
}
