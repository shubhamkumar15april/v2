using Forge.Modularity;
using Forge.Modules.Catalog.Application.Plans;
using Forge.Modules.Catalog.Application.Trainers;

namespace Forge.Modules.Catalog.Endpoints;

/// <summary>HTTP surface for trainers and plans: request in, one use case, response out.</summary>
internal static class CatalogEndpoints
{
    public static void Map(RouteGroupBuilder api)
    {
        MapTrainers(api);
        MapPlans(api);
    }

    private static void MapTrainers(RouteGroupBuilder api)
    {
        api.MapGet("/trainers", async (HttpRequest request, ListTrainers useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListTrainers", "List the branch's trainers.", ForgeAccess.Desk);

        api.MapGet("/trainers/{id}", async (string id, HttpResponse response, GetTrainer useCase, CancellationToken ct) =>
            {
                var trainer = await useCase.ExecuteAsync(id, ct).ConfigureAwait(false);
                response.SetVersion(trainer.Version);
                return TypedResults.Ok(trainer);
            })
            .Describe("GetTrainer", "Get a trainer with availability windows.", ForgeAccess.Staff);

        api.MapPost("/trainers", async (HttpContext http, CreateTrainer useCase, CancellationToken ct) =>
            {
                var trainer = await useCase.ExecuteAsync(await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false), ct)
                    .ConfigureAwait(false);
                http.Response.SetVersion(trainer.Version);
                return TypedResults.Created($"{ApiPaths.Prefix}/trainers/{trainer.Id}", trainer);
            })
            .Describe("CreateTrainer", "Add a trainer.", ForgeAccess.Management);

        api.MapPatch("/trainers/{id}", async (string id, HttpContext http, UpdateTrainer useCase, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false);
                var trainer = await useCase.ExecuteAsync(id, http.Request.IfMatch(), input, ct).ConfigureAwait(false);
                http.Response.SetVersion(trainer.Version);
                return TypedResults.Ok(trainer);
            })
            .Describe("UpdateTrainer", "Edit a trainer or change their status (requires If-Match).", ForgeAccess.Management);

        api.MapGet("/trainers/{id}/availability", async (string id, ListTrainerAvailability useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(id, ct).ConfigureAwait(false)))
            .Describe("ListTrainerAvailability", "List a trainer's availability windows.", ForgeAccess.Staff);

        api.MapPost("/trainers/{id}/availability", async (string id, HttpRequest request, AddTrainerAvailability useCase, CancellationToken ct) =>
            {
                var window = await useCase.ExecuteAsync(id, await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct)
                    .ConfigureAwait(false);
                return TypedResults.Created($"{ApiPaths.Prefix}/trainers/{id}/availability", window);
            })
            .Describe("CreateTrainerAvailability", "Add an availability window.", ForgeAccess.Management);

        api.MapDelete("/trainers/{id}/availability/{availabilityId}", async (string id, string availabilityId, RemoveTrainerAvailability useCase, CancellationToken ct) =>
            {
                await useCase.ExecuteAsync(id, availabilityId, ct).ConfigureAwait(false);
                return TypedResults.NoContent();
            })
            .Describe("DeleteTrainerAvailability", "Remove an availability window.", ForgeAccess.Management);
    }

    private static void MapPlans(RouteGroupBuilder api)
    {
        api.MapGet("/plans", async (HttpRequest request, ListPlans useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListPlans", "List plans with their price versions.", ForgeAccess.Desk);

        api.MapGet("/plans/{id}", async (string id, HttpResponse response, GetPlan useCase, CancellationToken ct) =>
            {
                var plan = await useCase.ExecuteAsync(id, ct).ConfigureAwait(false);
                response.SetVersion(plan.Version);
                return TypedResults.Ok(plan);
            })
            .Describe("GetPlan", "Get a plan with every price version.", ForgeAccess.Desk);

        api.MapPost("/plans", async (HttpContext http, CreatePlan useCase, CancellationToken ct) =>
            {
                var plan = await useCase.ExecuteAsync(await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false), ct)
                    .ConfigureAwait(false);
                http.Response.SetVersion(plan.Version);
                return TypedResults.Created($"{ApiPaths.Prefix}/plans/{plan.Id}", plan);
            })
            .Describe("CreatePlan", "Create a plan with its first price version.", ForgeAccess.Owners);

        api.MapPatch("/plans/{id}", async (string id, HttpContext http, UpdatePlan useCase, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false);
                var plan = await useCase.ExecuteAsync(id, http.Request.IfMatch(), input, ct).ConfigureAwait(false);
                http.Response.SetVersion(plan.Version);
                return TypedResults.Ok(plan);
            })
            .Describe("UpdatePlan", "Rename a plan or change its description (requires If-Match).", ForgeAccess.Owners);

        api.MapPost("/plans/{id}/versions", async (string id, HttpRequest request, AddPlanVersion useCase, CancellationToken ct) =>
            {
                var version = await useCase.ExecuteAsync(id, await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct)
                    .ConfigureAwait(false);
                return TypedResults.Created($"{ApiPaths.Prefix}/plans/{version.PlanId}", version);
            })
            .Describe("CreatePlanVersion", "Add a new price version to a plan.", ForgeAccess.Owners);

        api.MapPost("/plans/{id}/archive", async (string id, ArchivePlan useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(id, ct).ConfigureAwait(false)))
            .Describe("ArchivePlan", "Archive a plan so it can no longer be sold.", ForgeAccess.Owners);
    }

    private static RouteHandlerBuilder Describe(this RouteHandlerBuilder builder, string operationId, string summary, ForgeAccess access) =>
        builder.WithForgeAccess(access).WithName(operationId).WithTags("Catalog").WithSummary(summary);
}
