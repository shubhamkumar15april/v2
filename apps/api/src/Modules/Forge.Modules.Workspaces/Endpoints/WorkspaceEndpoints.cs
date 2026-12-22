using Forge.Application.Common;
using Forge.Modularity;
using Forge.Modules.Workspaces.Application;

namespace Forge.Modules.Workspaces.Endpoints;

/// <summary>Aggregated screen reads (workspaces.ts): one request, one session check, one connection per screen.</summary>
internal static class WorkspaceEndpoints
{
    public static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/overview/workspace", async (HttpContext http, WorkspaceComposer composer, CancellationToken ct) =>
            {
                Input.QueryKeys(http.Request.Query.Keys, []);
                var (b, unavailable) = await composer.ComposeAsync(http, WorkspaceFeeds.Overview, null, ct).ConfigureAwait(false);
                return TypedResults.Ok(new OverviewWorkspace(
                    b["overview"], b["insights"], b["renewals"], b["openInvoices"], b["classes"], b["plans"], b["audit"], unavailable));
            })
            .Describe(
                "GetOverviewWorkspace",
                "Overview screen in one request: GET /overview plus insights summary (30d), renewals due, open invoices, classes, plans and recent audit, each subject to its own role rule.",
                ForgeAccess.Desk);
        api.MapGet("/members/{id}/workspace", async (string id, HttpContext http, WorkspaceComposer composer, CancellationToken ct) =>
            {
                Input.QueryKeys(http.Request.Query.Keys, []);
                var (b, unavailable) = await composer.ComposeAsync(http, WorkspaceFeeds.Member, id, ct).ConfigureAwait(false);
                return TypedResults.Ok(new MemberWorkspace(
                    b["member"], b["trainers"], b["plans"], b["messagingConsent"], b["biometrics"], b["biometricMappings"], unavailable));
            })
            .Describe(
                "GetMemberWorkspace",
                "Member screen in one request: GET /members/{id} plus trainers, plans, messaging consent, biometric state and the member's biometric mappings, each subject to its own role rule.",
                ForgeAccess.Staff);
    }

    private static RouteHandlerBuilder Describe(this RouteHandlerBuilder builder, string operationId, string summary, ForgeAccess access) =>
        builder.WithForgeAccess(access).WithName(operationId).WithTags("Workspaces").WithSummary(summary);
}
