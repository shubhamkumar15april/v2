using Forge.Modularity;
using Forge.Modules.Organization.Application.Audit;
using Forge.Modules.Organization.Application.Branches;
using Forge.Modules.Organization.Application.Overview;
using Forge.Modules.Organization.Application.Preferences;
using Forge.Modules.Organization.Application.Settings;

namespace Forge.Modules.Organization.Endpoints;

/// <summary>HTTP surface for overview, branches, settings, workspace preferences and the audit log.</summary>
internal static class OrganizationEndpoints
{
    public static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/overview", async (HttpRequest request, GetOverview useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("GetOverview", "Today's counters for the branch dashboard.", ForgeAccess.Desk);

        api.MapGet("/branches", async (ListBranches useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(ct).ConfigureAwait(false)))
            .Describe("ListBranches", "Branches the signed-in user can switch to.", ForgeAccess.Session);

        api.MapPost("/branches", async (HttpRequest request, CreateBranch useCase, CancellationToken ct) =>
            {
                var created = await useCase.ExecuteAsync(await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct)
                    .ConfigureAwait(false);
                return TypedResults.Created($"{ApiPaths.Prefix}/branches/{created.Branch.Id}", created);
            })
            .Describe("CreateBranch", "Create a branch, copying policies and preferences from the current one.", ForgeAccess.Owners);

        api.MapGet("/settings", async (HttpContext http, GetSettings useCase, CancellationToken ct) =>
            {
                var settings = await useCase.ExecuteAsync(http.Request.QueryValues(), ct).ConfigureAwait(false);
                http.Response.SetVersion(settings.Branch.Version);
                return TypedResults.Ok(settings);
            })
            .Describe("GetSettings", "Branch settings, policies, workspace preferences and connector status.", ForgeAccess.Management);

        api.MapPatch("/settings", async (HttpContext http, UpdateSettings useCase, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false);
                var settings = await useCase.ExecuteAsync(http.Request.QueryValues(), http.Request.IfMatch(), input, ct).ConfigureAwait(false);
                http.Response.SetVersion(settings.Branch.Version);
                return TypedResults.Ok(settings);
            })
            .Describe("UpdateSettings", "Update branch settings (requires If-Match).", ForgeAccess.Owners);

        MapPreferences(api);

        api.MapGet("/audit", async (HttpRequest request, ListAuditEvents useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListAuditEvents", "The branch audit log, newest first.", ForgeAccess.Owners);
    }

    private static void MapPreferences(RouteGroupBuilder api)
    {
        api.MapGet("/preferences", async (HttpRequest request, WorkspacePreferenceService service, CancellationToken ct) =>
                TypedResults.Ok(await service.GetBranchAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("GetWorkspacePreferences", "The branch's workspace preferences.", ForgeAccess.Session);

        api.MapPut("/preferences", async (HttpRequest request, WorkspacePreferenceService service, CancellationToken ct) =>
                TypedResults.Ok(await service.PutBranchAsync(await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct)
                    .ConfigureAwait(false)))
            .Describe("UpdateWorkspacePreferences", "Replace the branch's workspace preferences.", ForgeAccess.Owners);

        api.MapGet("/me/preferences", async (HttpRequest request, WorkspacePreferenceService service, CancellationToken ct) =>
                TypedResults.Ok(await service.GetMineAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("GetMyPreferences", "The signed-in user's effective workspace preferences.", ForgeAccess.Session);

        api.MapPut("/me/preferences", async (HttpRequest request, WorkspacePreferenceService service, CancellationToken ct) =>
                TypedResults.Ok(await service.PutMineAsync(await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct)
                    .ConfigureAwait(false)))
            .Describe("UpdateMyPreferences", "Save a personal override of the workspace preferences.", ForgeAccess.Session);

        api.MapDelete("/me/preferences", async (HttpRequest request, WorkspacePreferenceService service, CancellationToken ct) =>
                TypedResults.Ok(await service.ResetMineAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ResetMyPreferences", "Drop the personal override and return to the branch preferences.", ForgeAccess.Session);
    }

    private static RouteHandlerBuilder Describe(this RouteHandlerBuilder builder, string operationId, string summary, ForgeAccess access) =>
        builder.WithForgeAccess(access).WithName(operationId).WithTags("Organization").WithSummary(summary);
}
