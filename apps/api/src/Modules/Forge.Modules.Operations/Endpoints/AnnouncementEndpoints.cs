using Forge.Application.Common;
using Forge.Modularity;
using Forge.Modules.Operations.Application.Announcements;

namespace Forge.Modules.Operations.Endpoints;

/// <summary>HTTP surface for announcements: reads the request, calls one use case, shapes the response. No SQL here.</summary>
internal static class AnnouncementEndpoints
{
    public static void Map(RouteGroupBuilder api)
    {
        api.MapGet(
                "/announcements",
                async (HttpRequest request, ListAnnouncements useCase, CancellationToken ct) =>
                    TypedResults.Ok(await useCase.ExecuteAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .WithForgeAccess(ForgeAccess.Session)
            .WithName("ListAnnouncements")
            .WithTags("Operations")
            .WithSummary("List announcements visible to the signed-in role.");

        api.MapPost(
                "/announcements",
                async (HttpRequest request, CreateAnnouncement useCase, CancellationToken ct) =>
                {
                    var input = await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false);
                    var created = await useCase.ExecuteAsync(input, ct).ConfigureAwait(false);
                    return TypedResults.Created($"{ApiPaths.Prefix}/announcements", created);
                })
            .WithForgeAccess(ForgeAccess.Management)
            .WithName("CreateAnnouncement")
            .WithTags("Operations")
            .WithSummary("Publish an announcement to staff, trainers or members.");
    }
}
