using Forge.Modularity;
using Forge.Modules.Classes.Application.Attendance;
using Forge.Modules.Classes.Application.Classes;
using Forge.Modules.Classes.Application.FrontDesk;

namespace Forge.Modules.Classes.Endpoints;

/// <summary>HTTP surface for classes, bookings, check-ins and the attendance list.</summary>
internal static class ClassEndpoints
{
    public static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/attendance", async (HttpRequest request, ListAttendance useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListAttendance", "List check-ins, newest first.", ForgeAccess.Desk);

        api.MapGet("/classes", async (HttpRequest request, ListClasses useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListClasses", "The class schedule with booking counts.", ForgeAccess.Session);

        api.MapPost("/classes", async (HttpContext http, SaveClass useCase, CancellationToken ct) =>
            {
                var saved = await useCase.CreateAsync(await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false), ct)
                    .ConfigureAwait(false);
                http.Response.SetVersion(saved.Version);
                return TypedResults.Created($"{ApiPaths.Prefix}/classes/{saved.Id}", saved);
            })
            .Describe("CreateClass", "Schedule a class.", ForgeAccess.Desk);

        api.MapGet("/classes/{id}", async (string id, HttpResponse response, GetClass useCase, CancellationToken ct) =>
            {
                var item = await useCase.ExecuteAsync(id, ct).ConfigureAwait(false);
                response.SetVersion(item.Version);
                return TypedResults.Ok(item);
            })
            .Describe("GetClass", "Get a class.", ForgeAccess.Session);

        api.MapPatch("/classes/{id}", async (string id, HttpContext http, SaveClass useCase, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false);
                var saved = await useCase.UpdateAsync(id, http.Request.IfMatch(), input, ct).ConfigureAwait(false);
                http.Response.SetVersion(saved.Version);
                return TypedResults.Ok(saved);
            })
            .Describe("UpdateClass", "Edit a class (requires If-Match).", ForgeAccess.Desk);

        api.MapPost("/classes/{id}/cancel", async (string id, CancelClass useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(id, ct).ConfigureAwait(false)))
            .Describe("CancelClass", "Cancel a class and its open bookings.", ForgeAccess.Desk);

        api.MapGet("/classes/{id}/bookings", async (string id, ListClassBookings useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(id, ct).ConfigureAwait(false)))
            .Describe("ListClassBookings", "Bookings and waitlist for a class.", ForgeAccess.Session);

        api.MapPost("/bookings/{id}/cancel", async (string id, CancelBooking useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(id, ct).ConfigureAwait(false)))
            .Describe("CancelBooking", "Cancel a booking and promote the waitlist.", ForgeAccess.Desk);

        api.MapPost("/bookings", async (HttpContext http, CreateBooking useCase, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false);
                var key = http.Request.Headers.TryGetValue("Idempotency-Key", out var value) ? value.ToString() : null;
                var response = await useCase.ExecuteAsync(input, key, http.Request.Path.Value ?? string.Empty, ct).ConfigureAwait(false);
                if (response.Location is { } location)
                {
                    http.Response.Headers.Location = $"{ApiPaths.Prefix}{location}";
                }

                return Results.Json(response.Body, statusCode: response.Status);
            })
            .Produces<BookingCreated>()
            .Produces<BookingCreated>(StatusCodes.Status201Created)
            .Describe("CreateBooking", "Book a member on a class, or waitlist them when it is full (Idempotency-Key required).", ForgeAccess.Desk);

        api.MapPost("/check-ins", async (HttpRequest request, CheckIn useCase, CancellationToken ct) =>
                await CheckInAsync(request, useCase, overrideAccess: false, ct).ConfigureAwait(false))
            .Produces<CheckInRecorded>(StatusCodes.Status201Created)
            .Describe("CheckIn", "Check a member in at the desk.", ForgeAccess.Desk);

        api.MapPost("/check-ins/overrides", async (HttpRequest request, CheckIn useCase, CancellationToken ct) =>
                await CheckInAsync(request, useCase, overrideAccess: true, ct).ConfigureAwait(false))
            .Produces<CheckInRecorded>(StatusCodes.Status201Created)
            .Describe("OverrideCheckIn", "Check a member in without active access, with a reason.", ForgeAccess.Management);
    }

    private static async Task<IResult> CheckInAsync(HttpRequest request, CheckIn useCase, bool overrideAccess, CancellationToken ct)
    {
        var input = await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false);
        var result = await useCase.ExecuteAsync(input, overrideAccess, ct).ConfigureAwait(false);
        return TypedResults.Created($"{ApiPaths.Prefix}/attendance/{result.Id}", result);
    }

    private static RouteHandlerBuilder Describe(this RouteHandlerBuilder builder, string operationId, string summary, ForgeAccess access) =>
        builder.WithForgeAccess(access).WithName(operationId).WithTags("Classes").WithSummary(summary);
}
