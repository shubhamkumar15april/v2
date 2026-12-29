using Forge.Application.Abstractions;
using Forge.Modularity;
using Forge.Modules.Operations.Application.Assets;
using Forge.Modules.Operations.Application.Complaints;
using Forge.Modules.Operations.Application.Expenses;
using Forge.Modules.Operations.Application.Inventory;
using Forge.Modules.Operations.Application.Maintenance;
using Forge.Modules.Operations.Domain;

namespace Forge.Modules.Operations.Endpoints;

/// <summary>HTTP surface for expenses, inventory, assets, maintenance and complaints: request in, one use case, response out.</summary>
internal static class OperationsEndpoints
{
    private static readonly ForgeAccess MaintenanceAccess = ForgeAccess.Custom("maintenanceAccess", [.. OperationsRules.MaintenanceRoles]);

    public static void Map(RouteGroupBuilder api)
    {
        MapExpenses(api);
        MapInventory(api);
        MapAssets(api);
        MapMaintenance(api);
        MapComplaints(api);
    }

    private static void MapExpenses(RouteGroupBuilder api)
    {
        api.MapGet("/expenses", async (HttpRequest request, ListExpenses useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListExpenses", "List expenses with date, category and text filters.", ForgeAccess.Management);

        api.MapPost("/expenses", async (HttpContext http, CreateExpense useCase, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false);
                var key = http.Request.Headers.TryGetValue("Idempotency-Key", out var value) ? value.ToString() : null;
                var response = await useCase.ExecuteAsync(input, key, http.Request.Path.Value ?? string.Empty, ct).ConfigureAwait(false);
                if (response.Location is not null)
                {
                    http.Response.Headers.Location = $"{ApiPaths.Prefix}{response.Location}";
                }

                return Results.Json(response.Body, statusCode: response.Status);
            })
            .Produces<ExpenseCreated>(StatusCodes.Status201Created)
            .Produces<ApprovalRequested>(StatusCodes.Status202Accepted)
            .Describe("CreateExpense", "Record an expense.", ForgeAccess.Management);

        api.MapPost("/expenses/{id}/void", async (string id, HttpRequest request, ReverseExpense useCase, CancellationToken ct) =>
            {
                var reversed = await useCase.ExecuteAsync(id, await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct).ConfigureAwait(false);
                return TypedResults.Created($"{ApiPaths.Prefix}/expenses/{reversed.Id}", reversed);
            })
            .Describe("VoidExpense", "Void an expense with a reversing entry.", ForgeAccess.Management);
    }

    private static void MapInventory(RouteGroupBuilder api)
    {
        api.MapGet("/inventory", async (HttpRequest request, ListInventory useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListInventory", "List inventory items with stock on hand.", ForgeAccess.Desk);

        api.MapPost("/inventory", async (HttpRequest request, CreateInventoryItem useCase, CancellationToken ct) =>
                TypedResults.Created(
                    $"{ApiPaths.Prefix}/inventory",
                    await useCase.ExecuteAsync(await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct).ConfigureAwait(false)))
            .Describe("CreateInventoryItem", "Add an inventory item.", ForgeAccess.Management);

        api.MapPost("/inventory/{id}/movements", async (string id, HttpContext http, RecordInventoryMovement useCase, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false);
                var key = http.Request.Headers.TryGetValue("Idempotency-Key", out var value) ? value.ToString() : null;
                var response = await useCase.ExecuteAsync(id, input, key, http.Request.Path.Value ?? string.Empty, ct).ConfigureAwait(false);
                if (response.Location is not null)
                {
                    http.Response.Headers.Location = $"{ApiPaths.Prefix}{response.Location}";
                }

                return Results.Json(response.Body, statusCode: response.Status);
            })
            .Produces<InventoryMovementCreated>(StatusCodes.Status201Created)
            .Describe("RecordInventoryMovement", "Record a stock movement.", ForgeAccess.Management);

        api.MapPut("/inventory/{id}/sale-price", async (string id, HttpContext http, SetSalePrice useCase, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false);
                var (result, version) = await useCase.ExecuteAsync(id, input, http.Request.IfMatch(), ct).ConfigureAwait(false);
                http.Response.SetVersion(version);
                return TypedResults.Ok(result);
            })
            .Describe("SetInventorySalePrice", "Set an item's sale price, or null to take it off sale (requires If-Match).", ForgeAccess.Management);
    }

    private static void MapAssets(RouteGroupBuilder api)
    {
        api.MapGet("/assets", async (HttpRequest request, ListAssets useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListAssets", "List equipment assets.", MaintenanceAccess);

        api.MapPost("/assets", async (HttpContext http, CreateAsset useCase, CancellationToken ct) =>
            {
                var asset = await useCase.ExecuteAsync(await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false), ct).ConfigureAwait(false);
                http.Response.SetVersion(asset.Version);
                return TypedResults.Created($"{ApiPaths.Prefix}/assets/{asset.Id}", asset);
            })
            .Describe("CreateAsset", "Register an equipment asset.", ForgeAccess.Management);

        api.MapPatch("/assets/{id}", async (string id, HttpContext http, UpdateAsset useCase, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false);
                var asset = await useCase.ExecuteAsync(id, http.Request.IfMatch(), input, ct).ConfigureAwait(false);
                http.Response.SetVersion(asset.Version);
                return TypedResults.Ok(asset);
            })
            .Describe("UpdateAsset", "Edit an asset's name, location or status (requires If-Match).", ForgeAccess.Management);
    }

    private static void MapMaintenance(RouteGroupBuilder api)
    {
        api.MapGet("/maintenance", async (HttpRequest request, ListMaintenanceTasks useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListMaintenanceTasks", "List maintenance tasks by due date.", MaintenanceAccess);

        api.MapPost("/maintenance", async (HttpRequest request, CreateMaintenanceTask useCase, CancellationToken ct) =>
                TypedResults.Created(
                    $"{ApiPaths.Prefix}/maintenance",
                    await useCase.ExecuteAsync(await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct).ConfigureAwait(false)))
            .Describe("CreateMaintenanceTask", "Schedule a maintenance task for an asset.", ForgeAccess.Management);

        api.MapPatch("/maintenance/{id}", async (string id, HttpContext http, UpdateMaintenanceTask useCase, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false);
                var task = await useCase.ExecuteAsync(id, http.Request.IfMatch(), input, ct).ConfigureAwait(false);
                http.Response.SetVersion(task.Version);
                return TypedResults.Ok(task);
            })
            .Describe("UpdateMaintenanceTask", "Update a maintenance task's status or assignee (requires If-Match).", MaintenanceAccess);
    }

    private static void MapComplaints(RouteGroupBuilder api)
    {
        api.MapGet("/complaints", async (HttpRequest request, ComplaintDesk complaints, CancellationToken ct) =>
                TypedResults.Ok(await complaints.ListAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListComplaints", "Complaints, open ones first.", ForgeAccess.Desk);

        api.MapPost("/complaints", async (HttpRequest request, ComplaintDesk complaints, CancellationToken ct) =>
            {
                var complaint = await complaints.CreateAsync(await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct).ConfigureAwait(false);
                return TypedResults.Created($"{ApiPaths.Prefix}/complaints/{complaint.Id}", complaint);
            })
            .Describe("CreateComplaint", "Log a complaint.", ForgeAccess.Desk);

        api.MapPatch("/complaints/{id}", async (string id, HttpContext http, ComplaintDesk complaints, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false);
                var complaint = await complaints.UpdateAsync(id, http.Request.IfMatch(), input, ct).ConfigureAwait(false);
                http.Response.SetVersion(complaint.Version);
                return TypedResults.Ok(complaint);
            })
            .Describe("UpdateComplaint", "Move, assign or resolve a complaint (requires If-Match). Only management closes one.", ForgeAccess.Desk);
    }

    private static RouteHandlerBuilder Describe(this RouteHandlerBuilder builder, string operationId, string summary, ForgeAccess access) =>
        builder.WithForgeAccess(access).WithName(operationId).WithTags("Operations").WithSummary(summary);
}
