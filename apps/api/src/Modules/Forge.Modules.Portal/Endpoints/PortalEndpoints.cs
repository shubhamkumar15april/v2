using Forge.Modularity;
using Forge.Modules.Portal.Application;

namespace Forge.Modules.Portal.Endpoints;

/// <summary>Workout plans, health consent and assessments, and the member and trainer portals (portal.ts).</summary>
internal static class PortalEndpoints
{
    private static readonly ForgeAccess PortalRoles = ForgeAccess.Custom("portalRoles", "trainer", "member");

    public static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/members/{id}/workout-plans", async (string id, ListWorkoutPlans useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(id, ct).ConfigureAwait(false)))
            .Describe("ListMemberWorkoutPlans", "Workout plans for a member (members see published versions only).", ForgeAccess.Session);
        api.MapPost("/members/{id}/workout-plans", async (string id, HttpRequest request, WriteWorkoutPlan useCase, CancellationToken ct) =>
            {
                var (memberId, body) = await useCase.CreatePlanAsync(id, await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct)
                    .ConfigureAwait(false);
                return TypedResults.Created($"{ApiPaths.Prefix}/members/{memberId}/workout-plans", body);
            })
            .Describe("CreateWorkoutPlan", "Create a workout plan with a draft version (assigned trainer).", ForgeAccess.Session);
        api.MapPost("/workout-plans/{id}/versions", async (string id, HttpRequest request, WriteWorkoutPlan useCase, CancellationToken ct) =>
            {
                var (memberId, body) = await useCase.AddVersionAsync(id, await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct)
                    .ConfigureAwait(false);
                return TypedResults.Created($"{ApiPaths.Prefix}/members/{memberId}/workout-plans", body);
            })
            .Describe("CreateWorkoutPlanVersion", "Add a draft version to a workout plan (assigned trainer).", ForgeAccess.Session);
        api.MapPost("/workout-plans/{id}/versions/{versionId}/publish", async (string id, string versionId, PublishWorkoutVersion useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(id, versionId, ct).ConfigureAwait(false)))
            .Describe("PublishWorkoutPlanVersion", "Publish a workout plan version; published versions are immutable.", ForgeAccess.Session);

        api.MapGet("/members/{id}/consents", async (string id, HealthRecords useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ListConsentsAsync(id, ct).ConfigureAwait(false)))
            .Describe("ListMemberConsents", "Health consent records for a member.", ForgeAccess.Session);
        api.MapPost("/members/{id}/consents", async (string id, HttpRequest request, HealthRecords useCase, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false);
                var granted = await useCase.GrantConsentAsync(id, input, ct).ConfigureAwait(false);
                return TypedResults.Created($"{ApiPaths.Prefix}/members/{granted.MemberId}/assessments", granted);
            })
            .Describe("GrantConsent", "Grant health consent (the member themself).", ForgeAccess.Session);
        api.MapPost("/consents/{id}/withdraw", async (string id, HealthRecords useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.WithdrawConsentAsync(id, ct).ConfigureAwait(false)))
            .Describe("WithdrawConsent", "Withdraw health consent (the member themself).", ForgeAccess.Session);
        api.MapGet("/members/{id}/assessments", async (string id, HealthRecords useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ListAssessmentsAsync(id, ct).ConfigureAwait(false)))
            .Describe("ListMemberAssessments", "Body assessments for a member, decrypted.", ForgeAccess.Session);
        api.MapPost("/members/{id}/assessments", async (string id, HttpRequest request, HealthRecords useCase, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false);
                var (memberId, body) = await useCase.CreateAssessmentAsync(id, input, ct).ConfigureAwait(false);
                return TypedResults.Created($"{ApiPaths.Prefix}/members/{memberId}/assessments", body);
            })
            .Describe("CreateMemberAssessment", "Record a body assessment (assigned trainer; needs active consent).", ForgeAccess.Session);

        api.MapGet("/portal/member", async (Portals useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.MemberAsync(ct).ConfigureAwait(false)))
            .Describe("GetMemberPortal", "The signed-in member's portal.", PortalRoles);
        api.MapGet("/portal/member/export", async (Portals useCase, CancellationToken ct) =>
            {
                var export = await useCase.ExportAsync(ct).ConfigureAwait(false);
                return CsvDownload.Create(export.FileName, export.Rows);
            })
            .Describe("ExportOwnMemberPortalData", "Download the signed-in member's own data as CSV.", PortalRoles)
            .Produces(StatusCodes.Status200OK, contentType: "text/csv");
        api.MapPost("/portal/member/deletion-request", async (HttpRequest request, Portals useCase, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false);
                var (result, created) = await useCase.RequestDeletionAsync(input, ct).ConfigureAwait(false);
                return created ? Results.Created($"{ApiPaths.Prefix}/portal/member", result) : Results.Ok(result);
            })
            .Produces<DeletionRequested>(StatusCodes.Status201Created)
            .Produces<DeletionRequested>(StatusCodes.Status200OK)
            .Describe("RequestOwnDeletion", "Ask the gym to delete the signed-in member's data.", PortalRoles);
        api.MapGet("/portal/trainer", async (Portals useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.TrainerAsync(ct).ConfigureAwait(false)))
            .Describe("GetTrainerPortal", "The signed-in trainer's portal.", PortalRoles);
    }

    private static RouteHandlerBuilder Describe(this RouteHandlerBuilder builder, string operationId, string summary, ForgeAccess access) =>
        builder.WithForgeAccess(access).WithName(operationId).WithTags("Portal").WithSummary(summary);
}
