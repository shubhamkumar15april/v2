using Forge.Modularity;
using Forge.Modules.Leads.Application.Leads;
using Forge.Modules.Leads.Application.Renewals;

namespace Forge.Modules.Leads.Endpoints;

/// <summary>HTTP surface for leads, conversion and renewal follow-ups: request in, one use case, response out.</summary>
internal static class LeadEndpoints
{
    public static void Map(RouteGroupBuilder api)
    {
        MapRenewals(api);
        MapLeads(api);
    }

    private static void MapRenewals(RouteGroupBuilder api)
    {
        api.MapGet("/renewals", async (HttpRequest request, ListRenewals useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListRenewals", "Memberships ending around today that have not been renewed.");

        api.MapPost("/memberships/{id}/follow-ups", async (string id, HttpRequest request, CreateFollowUp useCase, CancellationToken ct) =>
            {
                var followUp = await useCase.ExecuteAsync(id, await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct)
                    .ConfigureAwait(false);
                return TypedResults.Created($"{ApiPaths.Prefix}/renewals", followUp);
            })
            .Describe("CreateRenewalFollowUp", "Record a renewal follow-up for a membership.");

        api.MapPost("/memberships/{id}/follow-ups/{followUpId}/close", async (string id, string followUpId, CloseFollowUp useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(id, followUpId, ct).ConfigureAwait(false)))
            .Describe("CloseRenewalFollowUp", "Close a renewal follow-up.");
    }

    private static void MapLeads(RouteGroupBuilder api)
    {
        api.MapGet("/leads", async (HttpRequest request, ListLeads useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListLeads", "List leads with filters and the stage funnel.");

        api.MapGet("/leads/{id}", async (string id, HttpResponse response, GetLead useCase, CancellationToken ct) =>
            {
                var lead = await useCase.ExecuteAsync(id, ct).ConfigureAwait(false);
                response.SetVersion(lead.Version);
                return TypedResults.Ok(lead);
            })
            .Describe("GetLead", "Get a lead with its activity timeline and members sharing its phone.");

        api.MapPost("/leads", async (HttpContext http, CreateLead useCase, CancellationToken ct) =>
            {
                var lead = await useCase.ExecuteAsync(await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false), ct)
                    .ConfigureAwait(false);
                http.Response.SetVersion(lead.Version);
                return TypedResults.Created($"{ApiPaths.Prefix}/leads/{lead.Id}", lead);
            })
            .Describe("CreateLead", "Add a lead.");

        api.MapPatch("/leads/{id}", async (string id, HttpContext http, UpdateLead useCase, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false);
                var lead = await useCase.ExecuteAsync(id, http.Request.IfMatch(), input, ct).ConfigureAwait(false);
                http.Response.SetVersion(lead.Version);
                return TypedResults.Ok(lead);
            })
            .Describe("UpdateLead", "Edit a lead's contact details (requires If-Match).");

        api.MapPost("/leads/{id}/stage", async (string id, HttpRequest request, MoveLead useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(id, await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct)
                    .ConfigureAwait(false)))
            .Describe("TransitionLeadStage", "Move a lead along the funnel.");

        api.MapPost("/leads/{id}/convert", async (string id, HttpContext http, ConvertLead useCase, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false);
                var key = http.Request.Headers.TryGetValue("Idempotency-Key", out var value) ? value.ToString() : null;
                var response = await useCase.ExecuteAsync(id, input, key, http.Request.Path.Value ?? string.Empty, ct).ConfigureAwait(false);
                return Results.Json(response.Body, statusCode: response.Status);
            })
            .Produces<LeadConverted>()
            .Describe("ConvertLead", "Convert a lead into a new or confirmed existing member (Idempotency-Key required).");

        api.MapPost("/leads/{id}/activities", async (string id, HttpRequest request, AddLeadActivity useCase, CancellationToken ct) =>
            {
                var activity = await useCase.ExecuteAsync(id, await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct)
                    .ConfigureAwait(false);
                return TypedResults.Created($"{ApiPaths.Prefix}/leads/{id}", activity);
            })
            .Describe("AddLeadActivity", "Log an activity on a lead.");
    }

    /// <summary>Every lead and renewal operation is open to the desk group (owner, manager, reception).</summary>
    private static RouteHandlerBuilder Describe(this RouteHandlerBuilder builder, string operationId, string summary) =>
        builder.WithForgeAccess(ForgeAccess.Desk).WithName(operationId).WithTags("Leads").WithSummary(summary);
}
