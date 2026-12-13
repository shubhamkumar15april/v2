using Forge.Api.Pipeline;
using Yarp.ReverseProxy.Configuration;
using Yarp.ReverseProxy.Transforms;

namespace Forge.Api.Legacy;

/// <summary>
/// Strangler-fig fallback: every <c>/api/v1</c> operation not implemented by an enabled .NET module is forwarded,
/// unchanged, to the legacy Next.js BFF (<c>Forge:LegacyBff:BaseUrl</c>). The original Host header is preserved so
/// the BFF's origin/CSRF check still sees the browser-facing host; X-Forwarded-* carry scheme and client address.
/// Removed when the migration completes (Phase 8).
/// </summary>
public static class LegacyBffProxy
{
    public const string ConfigKey = "Forge:LegacyBff:BaseUrl";
    private const string RouteId = "legacy-bff";
    private const string ClusterId = "legacy-bff";

    public static bool IsConfigured(IConfiguration configuration) =>
        !string.IsNullOrWhiteSpace(configuration?[ConfigKey]);

    public static IServiceCollection AddLegacyBffProxy(this IServiceCollection services, IConfiguration configuration)
    {
        ArgumentNullException.ThrowIfNull(configuration);
        if (!IsConfigured(configuration))
        {
            return services;
        }

        var baseUrl = configuration[ConfigKey]!.TrimEnd('/') + "/";
        services.AddReverseProxy()
            .LoadFromMemory(
                [
                    new RouteConfig
                    {
                        RouteId = RouteId,
                        ClusterId = ClusterId,
                        Order = int.MaxValue,
                        Match = new RouteMatch { Path = $"{ApiPaths.Prefix}/{{**catch-all}}" },
                    },
                ],
                [
                    new ClusterConfig
                    {
                        ClusterId = ClusterId,
                        Destinations = new Dictionary<string, DestinationConfig>(StringComparer.Ordinal)
                        {
                            ["next"] = new() { Address = baseUrl },
                        },
                        HttpRequest = new Yarp.ReverseProxy.Forwarder.ForwarderRequestConfig
                        {
                            ActivityTimeout = TimeSpan.FromSeconds(120),
                        },
                    },
                ])
            .AddTransforms(context =>
            {
                context.CopyRequestHeaders = true;
                context.AddOriginalHost(useOriginal: true);
                context.AddXForwarded(ForwardedTransformActions.Set);
            });
        return services;
    }

    public static void MapLegacyBff(this IEndpointRouteBuilder endpoints, IConfiguration configuration)
    {
        if (IsConfigured(configuration))
        {
            endpoints.MapReverseProxy();
        }
    }
}
