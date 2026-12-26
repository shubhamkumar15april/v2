using System.Text.Json;
using Forge.Application.Common;
using Forge.Modularity;
using Forge.Modules.Workspaces.Application;

namespace Forge.Modules.Workspaces.Endpoints;

/// <summary>The read composed for Enroll and pay (workspaces.ts); every other page asks its own read to include the rest.</summary>
internal static class WorkspaceEndpoints
{
    public static void Map(RouteGroupBuilder api) =>
        api.MapGet("/enroll/workspace", async (HttpContext http, PageComposer composer, CancellationToken ct) =>
            {
                var query = http.Request.Query;
                Input.QueryKeys(query.Keys, ["memberId", "leadId"]);
                var (b, unavailable) = await composer.ComposeAsync(
                    http, EnrollWorkspace.Feeds, null, name => query[name].FirstOrDefault(), default(JsonElement), ct).ConfigureAwait(false);
                return TypedResults.Ok(new EnrollWorkspace(b["plans"], b["trainers"], b["member"], b["lead"], unavailable));
            })
            .WithForgeAccess(ForgeAccess.Desk)
            .WithName("GetEnrollWorkspace")
            .WithTags("Workspaces")
            .WithSummary("Enroll and pay in one request: plans, trainers and the member or lead named by memberId or leadId, each subject to its own role rule.");
}
