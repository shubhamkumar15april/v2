using Forge.Application.Abstractions;
using Forge.Modularity;
using Forge.Modules.Memberships.Application.Writes;

namespace Forge.Modules.Memberships.Endpoints;

/// <summary>HTTP surface of memberships.ts (6 operations).</summary>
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
            .Describe("CreateEnrollment", "Enroll an existing or new member on a plan and invoice it (Idempotency-Key required).", ForgeAccess.Desk);

        api.MapPost("/memberships/{id}/renew", async (string id, HttpContext http, MembershipWrites writes, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false);
                return Respond(
                    http, await writes.RenewAsync(id, input, IdempotencyKey(http.Request), http.Request.Path.Value ?? string.Empty, ct).ConfigureAwait(false));
            })
            .Produces<Renewal>(StatusCodes.Status201Created)
            .Describe("RenewMembership", "Renew the member's latest membership and invoice it (Idempotency-Key required).", ForgeAccess.Desk);

        api.MapPost("/memberships/{id}/freeze", async (string id, HttpRequest request, MembershipWrites writes, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false);
                var result = await writes.FreezeAsync(id, input, ct).ConfigureAwait(false);
                return TypedResults.Created($"{ApiPaths.Prefix}/members/{result.MemberId}", result.Body);
            })
            .Describe("FreezeMembership", "Freeze a membership now or schedule a freeze.", ForgeAccess.Desk);

        api.MapPost("/memberships/{id}/resume", async (string id, MembershipWrites writes, CancellationToken ct) =>
                TypedResults.Ok(await writes.ResumeAsync(id, ct).ConfigureAwait(false)))
            .Describe("ResumeMembership", "End an active freeze today and extend the membership.", ForgeAccess.Desk);

        api.MapPost("/memberships/{id}/freezes/{freezeId}/cancel", async (string id, string freezeId, MembershipWrites writes, CancellationToken ct) =>
                TypedResults.Ok(await writes.CancelFreezeAsync(id, freezeId, ct).ConfigureAwait(false)))
            .Describe("CancelScheduledFreeze", "Cancel a scheduled freeze.", ForgeAccess.Desk);

        api.MapPost("/memberships/{id}/cancel", async (string id, HttpRequest request, MembershipWrites writes, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false);
                return TypedResults.Ok(await writes.CancelAsync(id, input, ct).ConfigureAwait(false));
            })
            .Describe("CancelMembership", "Cancel a membership now or on a later date.", ForgeAccess.Management);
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
