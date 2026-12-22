using Forge.Modularity;
using Forge.Modules.Media.Application;
using Microsoft.AspNetCore.Http.HttpResults;

namespace Forge.Modules.Media.Endpoints;

/// <summary>Bunny Stream library settings, exercise videos, on-demand classes and the status webhook.</summary>
internal static class MediaEndpoints
{
    private static readonly ForgeAccess Authors = ForgeAccess.Custom("mediaAuthors", [.. MediaVideos.Authors]);

    public static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/media/library", async (HttpRequest request, MediaLibrarySettings useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.GetAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("GetMediaLibrary", "The branch's Bunny Stream library (keys masked).", ForgeAccess.Owners);
        api.MapPut("/media/library", async (HttpRequest request, MediaLibrarySettings useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.SaveAsync(
                        await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), $"{request.Scheme}://{request.Host}", ct)
                    .ConfigureAwait(false)))
            .Describe("SaveMediaLibrary", "Configure the Bunny Stream library; keys are encrypted at rest and the webhook URL is shown once.", ForgeAccess.Owners);

        api.MapGet("/media/videos", async (HttpRequest request, MediaVideos useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ListAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListMediaVideos", "Exercise videos and on-demand classes (members see ready videos shared with members).", ForgeAccess.Session);
        api.MapPost("/media/videos", async (HttpRequest request, MediaVideos useCase, CancellationToken ct) =>
            {
                var created = await useCase.CreateAsync(await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct).ConfigureAwait(false);
                return TypedResults.Created($"{ApiPaths.Prefix}/media/videos/{created.Video.Id}", created);
            })
            .Describe("CreateMediaVideo", "Create a video and a short-lived TUS signature; the browser uploads straight to Bunny.", Authors);
        api.MapGet("/media/videos/{id}/playback", async (string id, MediaVideos useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.PlaybackAsync(id, ct).ConfigureAwait(false)))
            .Describe("GetMediaPlayback", "A signed, expiring embed URL for an allowed viewer.", ForgeAccess.Session);
        api.MapPost("/media/videos/{id}/refresh", async (string id, MediaVideos useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.RefreshAsync(id, ct).ConfigureAwait(false)))
            .Describe("RefreshMediaVideo", "Re-read a video's processing status from Bunny.", Authors);
        api.MapDelete("/media/videos/{id}", async (string id, MediaVideos useCase, CancellationToken ct) =>
            {
                await useCase.DeleteAsync(id, ct).ConfigureAwait(false);
                return TypedResults.NoContent();
            })
            .Describe("DeleteMediaVideo", "Delete a video from Bunny and Forge.", ForgeAccess.Management);

        api.MapPost("/webhooks/media/{token}", async (string token, HttpRequest request, MediaWebhooks useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ReceiveAsync(token, t => JsonBody.ReadTextAsync(request, cancellationToken: t), ct).ConfigureAwait(false)))
            .Describe("ReceiveMediaWebhook", "Bunny Stream status callback; the status is re-read from Bunny, never taken from the payload.", ForgeAccess.Public);
    }

    private static RouteHandlerBuilder Describe(this RouteHandlerBuilder builder, string operationId, string summary, ForgeAccess access) =>
        builder.WithForgeAccess(access).WithName(operationId).WithTags("Media").WithSummary(summary);
}
