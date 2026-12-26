using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Modularity;
using Forge.Modules.Members.Application.Members;
using Forge.Modules.Members.Application.Suspensions;

namespace Forge.Modules.Members.Endpoints;

/// <summary>HTTP surface of members.ts, the suspension routes of frontdesk.ts and the inactive-member list of renewals.ts.</summary>
internal static class MemberEndpoints
{
    public static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/members", async (HttpRequest request, ListMembers useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListMembers", "Members of the branch, keyset-paged by id, with access status.", ForgeAccess.Staff);

        api.MapPost("/members", async (HttpContext http, MemberEditing useCase, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false);
                var key = http.Request.Headers.TryGetValue("Idempotency-Key", out var value) ? value.ToString() : null;
                var response = await useCase.CreateAsync(input, key, http.Request.Path.Value ?? string.Empty, ct).ConfigureAwait(false);
                var (id, version) = response.Body switch
                {
                    CreatedMember member => (member.Id, member.Version),
                    JsonElement replay => (replay.GetProperty("id").GetString()!, replay.GetProperty("version").GetInt32()),
                    _ => throw new InvalidOperationException("Unexpected create-member response."),
                };
                http.Response.SetVersion(version);
                http.Response.Headers.Location = $"{ApiPaths.Prefix}/members/{id}";
                return Results.Json(response.Body, statusCode: response.Status);
            })
            .Produces<CreatedMember>(StatusCodes.Status201Created)
            .Describe("CreateMember", "Create a member (duplicate phones need an Owner override).", ForgeAccess.Desk);

        api.MapGet("/members/deletion-requests", async (HttpRequest request, MemberQueries queries, CancellationToken ct) =>
                TypedResults.Ok(await queries.DeletionRequestsAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListDeletionRequests", "Member deletion requests, newest first.", ForgeAccess.Owners);

        api.MapGet("/members/inactive", async (HttpRequest request, ListInactiveMembers useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListInactiveMembers", "Members with a current membership who have not checked in lately.", ForgeAccess.Desk);

        MapSuspensions(api);

        api.MapGet("/members/{id}", async (string id, HttpContext http, MemberQueries queries, CancellationToken ct) =>
            {
                var member = await queries.GetAsync(id, http.Request.QueryValues(), ct).ConfigureAwait(false);
                http.Response.SetVersion(member.Version);
                return TypedResults.Ok(member);
            })
            .Describe("GetMember", "A member with balances, access status, attendance, trainers, bookings, memberships, suspensions and messaging consent.", ForgeAccess.Staff);

        api.MapPatch("/members/{id}", async (string id, HttpContext http, MemberEditing useCase, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false);
                var updated = await useCase.UpdateAsync(id, http.Request.QueryValues(), http.Request.IfMatch(), input, ct).ConfigureAwait(false);
                http.Response.SetVersion(updated.Version);
                return TypedResults.Ok(updated);
            })
            .Describe("UpdateMember", "Update a member's details or trainer (requires If-Match).", ForgeAccess.Desk);

        api.MapGet("/members/{id}/delete-check", async (string id, HttpContext http, MemberPrivacy privacy, CancellationToken ct) =>
            {
                var check = await privacy.DeleteCheckAsync(id, http.Request.QueryValues(), ct).ConfigureAwait(false);
                http.Response.SetVersion(check.Version);
                return TypedResults.Ok(check);
            })
            .Describe("CheckMemberDeleteEligibility", "Whether a member can be permanently deleted or anonymized.", ForgeAccess.Owners);

        api.MapDelete("/members/{id}", async (string id, HttpRequest request, MemberPrivacy privacy, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false);
                return TypedResults.Ok(await privacy.DeleteAsync(id, request.QueryValues(), request.IfMatch(), input, ct).ConfigureAwait(false));
            })
            .Describe("DeleteMember", "Permanently delete a member without ledger history (owner step-up).", ForgeAccess.Owners);

        api.MapGet("/members/{id}/history", async (string id, HttpRequest request, MemberQueries queries, CancellationToken ct) =>
                TypedResults.Ok(await queries.HistoryAsync(id, request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("GetMemberHistory", "A member's memberships and membership events.", ForgeAccess.Desk);

        api.MapGet("/members/{id}/export", async (string id, HttpRequest request, MemberPrivacy privacy, CancellationToken ct) =>
            {
                var export = await privacy.ExportAsync(id, request.QueryValues(), ct).ConfigureAwait(false);
                return export.Json is { } json ? TypedResults.Ok(json) : CsvDownload.Create(export.CsvFilename!, export.CsvRows!);
            })
            .Produces<MemberExport>()
            .Describe("ExportMember", "Export a member's record as JSON or CSV.", ForgeAccess.Owners);

        api.MapPost("/members/{id}/anonymize", async (string id, HttpRequest request, MemberPrivacy privacy, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false);
                return TypedResults.Ok(await privacy.AnonymizeAsync(id, input, ct).ConfigureAwait(false));
            })
            .Describe("AnonymizeMember", "Scrub a member's personal data (owner step-up).", ForgeAccess.Owners);

    }

    private static void MapSuspensions(RouteGroupBuilder api)
    {
        api.MapPut("/members/{id}/suspension", async (string id, HttpRequest request, MemberSuspensions suspensions, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false);
                return TypedResults.Ok(await suspensions.SetAsync(id, input, ct).ConfigureAwait(false));
            })
            .Describe("SetMemberSuspension", "Suspend a member (check-in, booking and device access are refused), or lift the suspension.", ForgeAccess.Management);
    }

    private static RouteHandlerBuilder Describe(this RouteHandlerBuilder builder, string operationId, string summary, ForgeAccess access) =>
        builder.WithForgeAccess(access).WithName(operationId).WithTags("Members").WithSummary(summary);
}
