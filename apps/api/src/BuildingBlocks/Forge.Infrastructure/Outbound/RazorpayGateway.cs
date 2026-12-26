using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Forge.Application.Abstractions;
using Forge.SharedKernel.Problems;

namespace Forge.Infrastructure.Outbound;

/// <summary>Port of platform/razorpay.ts: fixed host, HTTP Basic keys, 10 s timeout, 256 KiB response cap.</summary>
internal sealed partial class RazorpayGateway(IHttpClientFactory httpClientFactory, IProviderConnectivity connectivity) : IPaymentGateway
{
    private const string Api = "https://api.razorpay.com/v1";
    private const int MaxResponseBytes = 262_144;

    public async Task VerifyKeysAsync(PaymentGatewayKeys keys, CancellationToken cancellationToken)
    {
        try
        {
            await CallAsync(keys, HttpMethod.Get, "/payments?count=1", null, cancellationToken).ConfigureAwait(false);
        }
        catch (PaymentGatewayRefusalException)
        {
            throw KeysRejected();
        }
    }

    /// <summary>No name, phone or email goes to Razorpay: the payer types their own on its page.</summary>
    public async Task<PaymentLink> CreateLinkAsync(PaymentGatewayKeys keys, NewPaymentLink link, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(link);
        var body = JsonSerializer.Serialize(new Dictionary<string, object>
        {
            ["amount"] = link.AmountMinor,
            ["currency"] = link.Currency,
            ["accept_partial"] = false,
            ["description"] = link.Description,
            ["reference_id"] = link.ReferenceId,
            ["expire_by"] = link.ExpiresAt.ToUnixTimeSeconds(),
            ["notify"] = new Dictionary<string, bool> { ["sms"] = false, ["email"] = false },
            ["reminder_enable"] = false,
            ["notes"] = link.Notes,
        });
        return ReadLink(await CallAsync(keys, HttpMethod.Post, "/payment_links/", body, cancellationToken).ConfigureAwait(false));
    }

    public async Task<PaymentLink> GetLinkAsync(PaymentGatewayKeys keys, string linkId, CancellationToken cancellationToken) =>
        ReadLink(await CallAsync(keys, HttpMethod.Get, $"/payment_links/{Uri.EscapeDataString(linkId)}", null, cancellationToken).ConfigureAwait(false));

    public async Task<PaymentLink?> FindLinkAsync(PaymentGatewayKeys keys, string referenceId, CancellationToken cancellationToken)
    {
        var found = await CallAsync(
            keys, HttpMethod.Get, $"/payment_links/?reference_id={Uri.EscapeDataString(referenceId)}", null, cancellationToken).ConfigureAwait(false);
        if (found.TryGetProperty("payment_links", out var items) && items.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in items.EnumerateArray())
            {
                if (item.ValueKind == JsonValueKind.Object && Text(item, "reference_id") == referenceId)
                {
                    return ReadLink(item);
                }
            }
        }

        return null;
    }

    public async Task<PaymentLink> CancelLinkAsync(PaymentGatewayKeys keys, string linkId, CancellationToken cancellationToken) =>
        ReadLink(await CallAsync(keys, HttpMethod.Post, $"/payment_links/{Uri.EscapeDataString(linkId)}/cancel", null, cancellationToken)
            .ConfigureAwait(false));

    /// <summary>The reason stays in Forge: it may name a person.</summary>
    public async Task<ProviderRefund> CreateRefundAsync(PaymentGatewayKeys keys, NewProviderRefund refund, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(refund);
        var body = JsonSerializer.Serialize(new Dictionary<string, object>
        {
            ["amount"] = refund.AmountMinor,
            ["speed"] = "normal",
            ["receipt"] = refund.RequestId,
        });
        var made = await CallAsync(
            keys, HttpMethod.Post, $"/payments/{Uri.EscapeDataString(refund.PaymentId)}/refund", body, cancellationToken, refund.RequestId).ConfigureAwait(false);
        return ProviderRefund.Read(made) ?? throw Unavailable();
    }

    public async Task<ProviderRefund?> FindRefundAsync(PaymentGatewayKeys keys, string paymentId, string requestId, CancellationToken cancellationToken)
    {
        var found = await CallAsync(
            keys, HttpMethod.Get, $"/payments/{Uri.EscapeDataString(paymentId)}/refunds?count=100", null, cancellationToken).ConfigureAwait(false);
        return found.TryGetProperty("items", out var items) && items.ValueKind == JsonValueKind.Array
            ? items.EnumerateArray().Select(item => ProviderRefund.Read(item)).FirstOrDefault(refund => refund?.RequestId == requestId)
            : null;
    }

    private async Task<JsonElement> CallAsync(
        PaymentGatewayKeys keys, HttpMethod method, string path, string? body, CancellationToken cancellationToken, string? refundKey = null)
    {
        ArgumentNullException.ThrowIfNull(keys);
        using var request = new HttpRequestMessage(method, new Uri(Api + path));
        request.Headers.Accept.ParseAdd("application/json");
        request.Headers.Authorization = new AuthenticationHeaderValue(
            "Basic", Convert.ToBase64String(Encoding.UTF8.GetBytes($"{keys.KeyId}:{keys.KeySecret}")));
        if (refundKey is not null)
        {
            request.Headers.Add("X-Refund-Idempotency", refundKey);
        }

        if (body is not null)
        {
            request.Content = new StringContent(body, Encoding.UTF8, "application/json");
        }

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(10));
        try
        {
            using var response = await httpClientFactory.CreateClient(OutboundHttp.ClientName).SendAsync(request, timeout.Token).ConfigureAwait(false);
            JsonElement data = default;
            try
            {
                data = await OutboundHttp.ReadBoundedJsonAsync(response, MaxResponseBytes, timeout.Token).ConfigureAwait(false);
            }
            catch (JsonException)
            {
                // Judged by the status code below; a success without a JSON object is "unavailable".
            }

            if (response.StatusCode == HttpStatusCode.Unauthorized)
            {
                throw KeysRejected();
            }

            var status = (int)response.StatusCode;
            if (status is 429 or >= 500)
            {
                throw Unavailable();
            }

            if (!response.IsSuccessStatusCode)
            {
                var description = data.ValueKind == JsonValueKind.Object && data.TryGetProperty("error", out var error)
                    && error.ValueKind == JsonValueKind.Object ? Text(error, "description") : null;
                throw new PaymentGatewayRefusalException(
                    connectivity.Redact(description ?? $"HTTP {status.ToString(CultureInfo.InvariantCulture)}", [keys.KeySecret]))
                {
                    Status = status,
                };
            }

            return data.ValueKind == JsonValueKind.Object ? data : throw Unavailable();
        }
        catch (Exception ex) when (ex is HttpRequestException or IOException
            || (ex is OperationCanceledException && !cancellationToken.IsCancellationRequested)
            || ex is ForgeProblemException { Code: "upstream-payload-too-large" })
        {
            throw Unavailable();
        }
    }

    private static PaymentLink ReadLink(JsonElement raw)
    {
        var id = Text(raw, "id");
        var url = Text(raw, "short_url") ?? string.Empty;

        // The address goes into a QR code and a link the payer opens, so only a plain HTTPS address is accepted.
        if (id is null || url.Length > 255 || !PlainHttpsUrl().IsMatch(url))
        {
            throw Unavailable();
        }

        CapturedPayment? captured = null;
        if (raw.TryGetProperty("payments", out var payments) && payments.ValueKind == JsonValueKind.Array)
        {
            foreach (var payment in payments.EnumerateArray())
            {
                if (payment.ValueKind == JsonValueKind.Object && Text(payment, "status") == "captured" && Text(payment, "payment_id") is { } paymentId
                    && payment.TryGetProperty("amount", out var amount) && amount.ValueKind == JsonValueKind.Number && amount.TryGetInt64(out var minor))
                {
                    captured = new CapturedPayment(paymentId, minor);
                    break;
                }
            }
        }

        return new PaymentLink(id, url, Text(raw, "status") ?? string.Empty, captured);
    }

    private static string? Text(JsonElement source, string name) =>
        source.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;

    private static ForgeProblemException Unavailable() =>
        new(502, "payment-provider-unavailable", "Razorpay could not be reached. Try again, or take the payment another way.");

    private static ForgeProblemException KeysRejected() =>
        new(409, "payment-provider-keys-rejected", "Razorpay did not accept the Key ID and Key Secret. An owner can enter them again.");

    [GeneratedRegex(@"^https://[a-z0-9.-]+/[\w\-./]+\z", RegexOptions.IgnoreCase | RegexOptions.ECMAScript)]
    private static partial Regex PlainHttpsUrl();
}
