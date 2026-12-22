using System.Net;
using Forge.Infrastructure.Options;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Options;

namespace Forge.Infrastructure.Security;

/// <summary>
/// Port of <c>clientAddress()</c> (identity/credentials.ts) for Node-style hosting: when
/// <c>Forge:Http:TrustProxy</c> is on, the right-most <c>X-Forwarded-For</c> hop identifies the client;
/// otherwise every request shares the literal bucket "direct", exactly like the TypeScript BFF.
/// Works whether or not ASP.NET Core forwarded-headers processing already consumed the header.
/// </summary>
public sealed class ClientAddressResolver(IOptions<ForgeOptions> options)
{
    public const string Direct = "direct";

    public string Resolve(HttpContext context)
    {
        ArgumentNullException.ThrowIfNull(context);
        if (!options.Value.Http.TrustProxy)
        {
            return Direct;
        }

        var headers = context.Request.Headers;
        if (headers.ContainsKey("X-Original-For") && context.Connection.RemoteIpAddress is { } processed)
        {
            return Format(processed);
        }

        // With a configured proxy list, a header the forwarded-headers middleware left unprocessed came from an untrusted
        // peer: bucket by the connection address so a direct caller cannot choose its own rate-limit key.
        var http = options.Value.Http;
        if (http.KnownProxies.Count > 0 || http.KnownNetworks.Count > 0)
        {
            return context.Connection.RemoteIpAddress is { } remote ? Format(remote) : Direct;
        }

        var hops = headers["X-Forwarded-For"].ToString()
            .Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries);
        return hops.Length > 0 ? hops[^1] : Direct;
    }

    private static string Format(IPAddress address) =>
        (address.IsIPv4MappedToIPv6 ? address.MapToIPv4() : address).ToString();
}
