using System.Net;
using System.Net.Sockets;
using System.Text.Json;
using Forge.SharedKernel.Problems;
using Microsoft.Extensions.DependencyInjection;

namespace Forge.Infrastructure.Outbound;

/// <summary>
/// The named <see cref="HttpClient"/> for user-configured hosts: no redirects, no cookies, no proxy, and a
/// connect callback that resolves the host itself and refuses any address <see cref="OutboundGuard"/> blocks.
/// Set <see cref="AllowPrivateLan"/> on a request to let RFC 1918 LAN gateways through.
/// </summary>
public static class OutboundHttp
{
    public const string ClientName = "forge-outbound";

    /// <summary>Per-request flag read by the connect callback.</summary>
    public static readonly HttpRequestOptionsKey<bool> AllowPrivateLan = new("forge.outbound.allowPrivateLan");

    public static IServiceCollection AddForgeOutboundHttp(this IServiceCollection services)
    {
        services.AddHttpClient(ClientName, client => client.Timeout = Timeout.InfiniteTimeSpan)
            .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler
            {
                AllowAutoRedirect = false,
                UseCookies = false,
                UseProxy = false,
                ConnectCallback = ConnectAsync,
            });
        return services;
    }

    /// <summary>Reads a JSON body up to <paramref name="maxBytes"/> (<c>readBoundedJsonResponse()</c>); 502 when larger.</summary>
    public static async Task<JsonElement> ReadBoundedJsonAsync(HttpResponseMessage response, int maxBytes, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(response);
        if (response.Content.Headers.ContentLength is { } length && length > maxBytes)
        {
            throw TooLarge();
        }

        var stream = await response.Content.ReadAsStreamAsync(cancellationToken).ConfigureAwait(false);
        await using (stream.ConfigureAwait(false))
        {
            using var buffer = new MemoryStream();
            var chunk = new byte[16 * 1024];
            int read;
            while ((read = await stream.ReadAsync(chunk, cancellationToken).ConfigureAwait(false)) > 0)
            {
                if (buffer.Length + read > maxBytes)
                {
                    throw TooLarge();
                }

                buffer.Write(chunk, 0, read);
            }

            using var document = JsonDocument.Parse(buffer.ToArray());
            return document.RootElement.Clone();
        }
    }

    private static ForgeProblemException TooLarge() =>
        new(502, "upstream-payload-too-large", "External gateway response exceeded safety size limit.");

    private static async ValueTask<Stream> ConnectAsync(SocketsHttpConnectionContext context, CancellationToken cancellationToken)
    {
        var allowLan = context.InitialRequestMessage.Options.TryGetValue(AllowPrivateLan, out var flag) && flag;
        var host = context.DnsEndPoint.Host;
        var addresses = IPAddress.TryParse(OutboundGuard.NormalizeHost(host), out var literal)
            ? [literal]
            : await Dns.GetHostAddressesAsync(host, cancellationToken).ConfigureAwait(false);
        var allowed = addresses.Where(address => OutboundGuard.IsAllowedAddress(address, allowLan)).ToArray();
        if (allowed.Length == 0 || allowed.Length != addresses.Length)
        {
            throw new HttpRequestException($"Outbound connection to {host} was blocked by the SSRF guard.");
        }

        var socket = new Socket(SocketType.Stream, ProtocolType.Tcp) { NoDelay = true };
        try
        {
            await socket.ConnectAsync(allowed, context.DnsEndPoint.Port, cancellationToken).ConfigureAwait(false);
            return new NetworkStream(socket, ownsSocket: true);
        }
        catch
        {
            socket.Dispose();
            throw;
        }
    }
}
