using Forge.Modularity;
using Forge.Modules.Organization.Application.Audit;
using Forge.Modules.Organization.Application.Branches;
using Forge.Modules.Organization.Application.Overview;
using Forge.Modules.Organization.Application.Preferences;
using Forge.Modules.Organization.Application.Settings;
using Forge.Modules.Organization.Application.Shifts;

namespace Forge.Modules.Organization.Endpoints;

/// <summary>HTTP surface for overview, branches, settings, workspace preferences, staff shifts and the audit log.</summary>
internal static class OrganizationEndpoints
{
    public static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/overview", async (HttpRequest request, GetOverview useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("GetOverview", "Today's counters for the branch dashboard.", ForgeAccess.Desk);

        api.MapGet("/branches", async (HttpRequest request, ListBranches useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListBranches", "Branches the signed-in user can switch to.", ForgeAccess.Session);

        api.MapPost("/branches", async (HttpRequest request, CreateBranch useCase, CancellationToken ct) =>
            {
                var created = await useCase.ExecuteAsync(await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct)
                    .ConfigureAwait(false);
                return TypedResults.Created($"{ApiPaths.Prefix}/branches/{created.Branch.Id}", created);
            })
            .Describe("CreateBranch", "Create a branch, copying policies and preferences from the current one.", ForgeAccess.Owners);

        api.MapGet("/branches/overview", async (HttpRequest request, GetBranchOverview useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("GetBranchOverview", "Every branch side by side for a period: counts and sums only.", ForgeAccess.Owners);

        api.MapPatch("/branches/{id}", async (string id, HttpContext http, UpdateBranch useCase, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false);
                var branch = await useCase.ExecuteAsync(id, http.Request.IfMatch(), input, ct).ConfigureAwait(false);
                http.Response.SetVersion(branch.Version);
                return TypedResults.Ok(branch);
            })
            .Describe("UpdateBranch", "Edit, close or reopen any branch (requires If-Match).", ForgeAccess.Owners);

        api.MapGet("/branches/{id}/history", async (string id, HttpRequest request, ListBranchHistory useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(id, request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListBranchHistory", "Who changed a branch and when, newest first.", ForgeAccess.Owners);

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
        MapShifts(api);

        api.MapGet("/audit", async (HttpRequest request, ListAuditEvents useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListAuditEvents", "The branch audit log, newest first.", ForgeAccess.Owners);
    }

    private static void MapPreferences(RouteGroupBuilder api)
    {
        api.MapGet("/me/preferences", async (HttpRequest request, WorkspacePreferenceService service, CancellationToken ct) =>
                TypedResults.Ok(await service.GetMineAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("GetMyPreferences", "The signed-in user's effective workspace preferences.", ForgeAccess.Session);

        api.MapPut("/me/preferences", async (HttpRequest request, WorkspacePreferenceService service, CancellationToken ct) =>
                TypedResults.Ok(await service.PutMineAsync(await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct)
                    .ConfigureAwait(false)))
            .Describe("UpdateMyPreferences", "Save a personal override of the workspace preferences, or drop it with null.", ForgeAccess.Session);

    }

    private static void MapShifts(RouteGroupBuilder api)
    {
        api.MapGet("/shifts", async (HttpRequest request, StaffShifts shifts, CancellationToken ct) =>
                TypedResults.Ok(await shifts.ListAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListShifts", "Staff shifts overlapping a period of at most 62 days.", ForgeAccess.Staff);

        api.MapPost("/shifts", async (HttpRequest request, StaffShifts shifts, CancellationToken ct) =>
            {
                var shift = await shifts.CreateAsync(await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct).ConfigureAwait(false);
                return TypedResults.Created($"{ApiPaths.Prefix}/shifts/{shift.Id}", shift);
            })
            .Describe("CreateShift", "Plan a shift for a staff member; shifts of one person never overlap.", ForgeAccess.Management);

        api.MapDelete("/shifts/{id}", async (string id, StaffShifts shifts, CancellationToken ct) =>
            {
                await shifts.DeleteAsync(id, ct).ConfigureAwait(false);
                return TypedResults.NoContent();
            })
            .Describe("DeleteShift", "Delete a shift that has not ended.", ForgeAccess.Management);
    }

    private static RouteHandlerBuilder Describe(this RouteHandlerBuilder builder, string operationId, string summary, ForgeAccess access) =>
        builder.WithForgeAccess(access).WithName(operationId).WithTags("Organization").WithSummary(summary);
}
