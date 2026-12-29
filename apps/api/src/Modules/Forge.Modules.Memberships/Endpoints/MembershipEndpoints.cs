using Forge.Application.Abstractions;
using Forge.Modularity;
using Forge.Modules.Memberships.Application.Transfers;
using Forge.Modules.Memberships.Application.Writes;

namespace Forge.Modules.Memberships.Endpoints;

/// <summary>HTTP surface of memberships.ts, member-transfer.ts and the auto-renew run of renewals.ts (7 operations).</summary>
internal static class MembershipEndpoints
{
    public static void Map(RouteGroupBuilder api)
    {
        api.MapPost("/enrollments", async (HttpContext http, MembershipWrites writes, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false);
                return Respond(http, await writes.EnrollAsync(input, IdempotencyKey(http.Request), http.Request.Path.Value ?? string.Empty, ct).ConfigureAwait(false));
            })
            .Produces<Enrollment>(StatusCodes.Status201Created)
            .Produces<ApprovalRequested>(StatusCodes.Status202Accepted)
            .Describe("CreateEnrollment", "Enroll an existing or new member on a plan and invoice it (Idempotency-Key required).", ForgeAccess.Desk);

        api.MapPost("/memberships/{id}/renew", async (string id, HttpContext http, MembershipWrites writes, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false);
                return Respond(
                    http, await writes.RenewAsync(id, input, IdempotencyKey(http.Request), http.Request.Path.Value ?? string.Empty, ct).ConfigureAwait(false));
            })
            .Produces<Renewal>(StatusCodes.Status201Created)
            .Produces<ApprovalRequested>(StatusCodes.Status202Accepted)
            .Describe("RenewMembership", "Renew the member's latest membership and invoice it (Idempotency-Key required).", ForgeAccess.Desk);

        api.MapPatch("/memberships/{id}", async (string id, HttpRequest request, PatchMembership useCase, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false);
                return TypedResults.Ok(await useCase.ExecuteAsync(id, input, ct).ConfigureAwait(false));
            })
            .Describe("UpdateMembership", "Freeze a membership, end its freeze, or set auto-renew (one change per request).", ForgeAccess.Desk);

        api.MapPost("/memberships/{id}/cancel", async (string id, HttpRequest request, MembershipWrites writes, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false);
                return TypedResults.Ok(await writes.CancelAsync(id, input, ct).ConfigureAwait(false));
            })
            .Describe("CancelMembership", "Cancel a membership now or on a later date.", ForgeAccess.Management);

        api.MapPost("/memberships/{id}/change-plan", async (string id, HttpContext http, MembershipWrites writes, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false);
                return Respond(
                    http, await writes.ChangePlanAsync(id, input, IdempotencyKey(http.Request), http.Request.Path.Value ?? string.Empty, ct).ConfigureAwait(false));
            })
            .Produces<PlanChanged>(StatusCodes.Status201Created)
            .Produces<ApprovalRequested>(StatusCodes.Status202Accepted)
            .Describe("ChangeMembershipPlan", "Move a member to another plan from today and invoice it (Idempotency-Key required).", ForgeAccess.Management);

        api.MapPost("/members/{id}/transfer", async (string id, HttpContext http, TransferMember useCase, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false);
                return Respond(
                    http, await useCase.ExecuteAsync(id, input, IdempotencyKey(http.Request), http.Request.Path.Value ?? string.Empty, ct).ConfigureAwait(false));
            })
            .Produces<MemberTransferred>(StatusCodes.Status201Created)
            .Describe("TransferMember", "Move a member and the rest of their plan to another branch (Idempotency-Key required).", ForgeAccess.Owners);

        api.MapPost("/renewals/auto-run", async (HttpRequest request, AutoRenewals autoRenewals, CancellationToken ct) =>
                TypedResults.Ok(await autoRenewals.RunAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("RunAutoRenewals", "Renew and invoice the auto-renew memberships that are due; nothing is charged.", ForgeAccess.Management);
    }

    private static string? IdempotencyKey(HttpRequest request) =>
        request.Headers.TryGetValue("Idempotency-Key", out var value) ? value.ToString() : null;

    /// <summary>Replays carry no Location, like the BFF.</summary>
    private static IResult Respond(HttpContext http, IdempotentResponse response)
    {
        if (response.Location is { } location)
        {
            http.Response.Headers.Location = $"{ApiPaths.Prefix}{location}";
        }

        return Results.Json(response.Body, statusCode: response.Status);
    }

    private static RouteHandlerBuilder Describe(this RouteHandlerBuilder builder, string operationId, string summary, ForgeAccess access) =>
        builder.WithForgeAccess(access).WithName(operationId).WithTags("Memberships").WithSummary(summary);
}
