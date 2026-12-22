using Forge.Modularity;
using Forge.Modules.Media.Application;
using Forge.Modules.Media.Endpoints;
using Forge.Modules.Media.Infrastructure;

namespace Forge.Modules.Media;

/// <summary>
/// Bunny Stream video (ADR 0006): exercise videos and on-demand classes, uploaded from the browser straight to Bunny
/// and played through signed, expiring embed URLs (8 operations). New in .NET (no BFF counterpart).
/// Enabled by <c>Forge:Migration:Modules:Media</c>.
/// </summary>
public sealed class MediaModule : IForgeModule
{
    public string Name => "Media";

    public void AddServices(IServiceCollection services)
    {
        services.AddHttpClient(BunnyStreamClient.HttpClientName, client => client.Timeout = TimeSpan.FromSeconds(15));
        services.AddScoped<IBunnyStreamApi, BunnyStreamClient>();
        services.AddScoped<IMediaStore, MediaStore>();
        services.AddScoped<MediaLibrarySettings>();
        services.AddScoped<MediaVideos>();
        services.AddScoped<MediaWebhooks>();
    }

    public void MapEndpoints(RouteGroupBuilder api)
    {
        ArgumentNullException.ThrowIfNull(api);
        MediaEndpoints.Map(api);
    }
}
