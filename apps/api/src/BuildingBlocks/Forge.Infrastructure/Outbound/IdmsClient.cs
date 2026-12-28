using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Forge.SharedKernel.Problems;

namespace Forge.Infrastructure.Outbound;

/// <summary>How to reach a branch's TimeWatch iDMS gateway (decrypted API key).</summary>
public sealed record IdmsConnection(string BaseUrl, string ApiKey, bool AllowLanHttp)
{
    /// <summary>How long a call may take.</summary>
    public TimeSpan Timeout { get; init; } = TimeSpan.FromSeconds(10);
}

/// <summary>An iDMS reply: its message and the <c>Data</c> payload (an empty array when absent).</summary>
public sealed record IdmsReply(string Message, JsonElement Data);

/// <summary>
/// TimeWatch iDMS client (port of platform/biometric-idms.ts): <c>POST {base}/TimeWatchAPI/{operation}</c> with the
/// <c>X-Api-Key</c> header, through the SSRF-guarded client, 10 s timeout and a 2 MiB response cap. Problems and
/// their messages match the BFF (<c>biometric-gateway-unreachable</c>, <c>-error</c>, <c>-rejected</c>).
/// </summary>
public sealed class IdmsClient(IHttpClientFactory httpClientFactory)
{
    private const int MaxResponseBytes = 2 * 1024 * 1024;

    /// <summary><c>normalizeIdmsBaseUrl()</c>: validates the gateway URL and strips trailing slashes and <c>/TimeWatchAPI</c>.</summary>
    public static string NormalizeBaseUrl(string rawUrl, bool allowLanHttp)
    {
        ArgumentNullException.ThrowIfNull(rawUrl);
        if (!Uri.TryCreate(rawUrl.Trim(), UriKind.Absolute, out var parsed))
        {
            throw Problem.Invalid("Enter a valid TimeWatch iDMS endpoint URL (e.g. https://idms.yourgym.com or http://192.168.1.66:8001).");
        }

        if (parsed.UserInfo.Length > 0 || parsed.Query.Length > 0 || parsed.Fragment.Length > 0)
        {
            throw Problem.Invalid("Biometric gateway URL must not contain embedded credentials, query strings, or fragments.");
        }

        var host = OutboundGuard.NormalizeHost(parsed.Host);
        if (OutboundGuard.IsDangerousHostname(host, includeLocaltest: false))
        {
            throw Problem.Invalid("Blocked internal or metadata host in biometric gateway URL.");
        }

        if (OutboundGuard.IsNonPublicIp(host) && (!allowLanHttp || !OutboundGuard.IsPermittedPrivateLan(host)))
        {
            throw Problem.Invalid("Blocked private, loopback, or link-local IP address in biometric gateway URL.");
        }

        if (parsed.Scheme == "http")
        {
            if (!allowLanHttp || !OutboundGuard.IsPermittedPrivateLan(host))
            {
                throw Problem.Invalid("Plaintext HTTP requires enabling the private LAN gateway override with an RFC-1918 LAN address.");
            }
        }
        else if (parsed.Scheme != "https")
        {
            throw Problem.Invalid("Biometric gateway URL must use HTTPS (or HTTP with LAN override enabled).");
        }

        var path = parsed.AbsolutePath.TrimEnd('/');
        if (path.EndsWith("/TimeWatchAPI", StringComparison.OrdinalIgnoreCase))
        {
            path = path[..^"/TimeWatchAPI".Length];
        }

        return parsed.GetLeftPart(UriPartial.Authority) + path;
    }

    public async Task<IdmsReply> CallAsync(IdmsConnection connection, string operation, JsonObject payload, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(connection);
        ArgumentNullException.ThrowIfNull(payload);
        var url = new Uri($"{NormalizeBaseUrl(connection.BaseUrl, connection.AllowLanHttp)}/TimeWatchAPI/{operation}");
        await OutboundGuard.AssertSafeTargetAsync(url, connection.AllowLanHttp, cancellationToken).ConfigureAwait(false);

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(connection.Timeout);
        using var request = new HttpRequestMessage(HttpMethod.Post, url)
        {
            Content = new StringContent(payload.ToJsonString(), Encoding.UTF8, "application/json"),
        };
        request.Headers.Accept.ParseAdd("application/json");
        request.Headers.TryAddWithoutValidation("X-Api-Key", connection.ApiKey);
        request.Options.Set(OutboundHttp.AllowPrivateLan, connection.AllowLanHttp);

        HttpResponseMessage response;
        try
        {
            response = await httpClientFactory.CreateClient(OutboundHttp.ClientName).SendAsync(request, timeout.Token).ConfigureAwait(false);
        }
        catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException && !cancellationToken.IsCancellationRequested)
        {
            throw new ForgeProblemException(
                502,
                "biometric-gateway-unreachable",
                "Could not reach the biometric gateway. Verify the gateway URL, tunnel, and device bridge availability.");
        }

        using (response)
        {
            JsonElement body;
            try
            {
                body = await OutboundHttp.ReadBoundedJsonAsync(response, MaxResponseBytes, timeout.Token).ConfigureAwait(false);
            }
            catch (Exception ex) when (ex is JsonException or HttpRequestException or OperationCanceledException && !cancellationToken.IsCancellationRequested)
            {
                throw new ForgeProblemException(
                    502,
                    "biometric-gateway-error",
                    $"Biometric gateway returned an unreadable response (HTTP {(int)response.StatusCode}).");
            }

            var message = body.ValueKind == JsonValueKind.Object && body.TryGetProperty("Message", out var m) && m.ValueKind == JsonValueKind.String
                ? m.GetString()!
                : null;
            var failed = body.ValueKind == JsonValueKind.Object && body.TryGetProperty("Success", out var s) && s.ValueKind == JsonValueKind.False;
            if (!response.IsSuccessStatusCode || failed)
            {
                var raw = !string.IsNullOrWhiteSpace(message)
                    ? message.Trim()
                    : $"Biometric gateway rejected {operation} (HTTP {(int)response.StatusCode}).";
                var status = response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden ? 502 : 422;
                throw new ForgeProblemException(status, "biometric-gateway-rejected", OutboundGuard.Redact(raw, [connection.ApiKey]));
            }

            var data = body.ValueKind == JsonValueKind.Object && body.TryGetProperty("Data", out var d) && d.ValueKind != JsonValueKind.Null
                ? d.Clone()
                : JsonDocument.Parse("[]").RootElement.Clone();
            return new IdmsReply(message ?? "OK", data);
        }
    }

    /// <summary><c>idmsAddUser()</c>.</summary>
    public Task<IdmsReply> AddUserAsync(
        IdmsConnection connection,
        string userId,
        string name,
        string deviceId,
        string? accessFrom,
        string? accessTo,
        string? card,
        CancellationToken cancellationToken)
    {
        var payload = new JsonObject { ["UserID"] = userId, ["Name"] = name, ["DeviceID"] = deviceId };
        if (!string.IsNullOrEmpty(accessFrom))
        {
            payload["AccesstimeFrom"] = accessFrom;
        }

        if (!string.IsNullOrEmpty(accessTo))
        {
            payload["AccesstimeTo"] = accessTo;
        }

        if (!string.IsNullOrEmpty(card))
        {
            payload["Card"] = card;
        }

        return CallAsync(connection, "AddUser", payload, cancellationToken);
    }

    /// <summary><c>idmsDeleteUser()</c>.</summary>
    public Task<IdmsReply> DeleteUserAsync(IdmsConnection connection, string userId, string deviceId, CancellationToken cancellationToken) =>
        CallAsync(connection, "DeleteUser", new JsonObject { ["UserID"] = userId, ["DeviceID"] = deviceId }, cancellationToken);
}
