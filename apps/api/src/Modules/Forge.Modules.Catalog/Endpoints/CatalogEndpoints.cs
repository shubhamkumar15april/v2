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
            .Describe("UpdateTrainer", "Change a trainer's name, specialty or contact details (requires If-Match).", ForgeAccess.Management);

    }

    private static void MapPlans(RouteGroupBuilder api)
    {
        api.MapGet("/plans", async (HttpRequest request, ListPlans useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListPlans", "List plans with their price versions.", ForgeAccess.Desk);

        api.MapPost("/plans", async (HttpContext http, CreatePlan useCase, CancellationToken ct) =>
            {
                var plan = await useCase.ExecuteAsync(await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false), ct)
                    .ConfigureAwait(false);
                http.Response.SetVersion(plan.Version);
                return TypedResults.Created($"{ApiPaths.Prefix}/plans", plan);
            })
            .Describe("CreatePlan", "Create a plan with its first price version.", ForgeAccess.Owners);

        api.MapPatch("/plans/{id}", async (string id, HttpContext http, UpdatePlan useCase, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false);
                var plan = await useCase.ExecuteAsync(id, http.Request.IfMatch(), input, ct).ConfigureAwait(false);
                http.Response.SetVersion(plan.Version);
                return TypedResults.Ok(plan);
            })
            .Describe("UpdatePlan", "Rename a plan, change its description, or archive it (requires If-Match).", ForgeAccess.Owners);

        api.MapPost("/plans/{id}/versions", async (string id, HttpRequest request, AddPlanVersion useCase, CancellationToken ct) =>
            {
                var version = await useCase.ExecuteAsync(id, await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct)
                    .ConfigureAwait(false);
                return TypedResults.Created($"{ApiPaths.Prefix}/plans", version);
            })
            .Describe("CreatePlanVersion", "Add a new price version to a plan.", ForgeAccess.Owners);
    }

    private static RouteHandlerBuilder Describe(this RouteHandlerBuilder builder, string operationId, string summary, ForgeAccess access) =>
        builder.WithForgeAccess(access).WithName(operationId).WithTags("Catalog").WithSummary(summary);
}
