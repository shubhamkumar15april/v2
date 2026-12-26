using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Classes.Application.Classes;

/// <summary>
/// <c>writeClass()</c>: <c>POST /classes</c> and <c>PATCH /classes/{id}</c> (desk; PATCH needs If-Match). On update every
/// omitted field keeps its stored value. Validation order: name, trainerId, startsAt, endsAt, end after start,
/// capacity, trainer exists, delivery; then (update) capacity not below current bookings. Seats added to an upcoming
/// scheduled class are first offered to the waitlist, so new bookings cannot jump the queue.
/// </summary>
public sealed class SaveClass(
    ICurrentSession currentSession, IBranchDirectory branches, IUnitOfWork unitOfWork, IClassStore store, CancelClass cancelClass, MarkAttendance markAttendance,
    IAuditWriter audit,
    IClock clock)
{
    public Task<ClassItem> CreateAsync(JsonElement input, CancellationToken cancellationToken) => SaveAsync(null, null, input, cancellationToken);

    public Task<ClassItem> UpdateAsync(string id, string? ifMatch, JsonElement input, CancellationToken cancellationToken) =>
        SaveAsync(id, ifMatch, input, cancellationToken);

    private async Task<ClassItem> SaveAsync(string? id, string? ifMatch, JsonElement input, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        return await unitOfWork.InTransactionAsync(
                async ct =>
                {
                    ClassRecord? existing = null;
                    if (id is not null)
                    {
                        existing = await ClassAccess.RequireAsync(store, id, session.BranchId, forUpdate: true, ct).ConfigureAwait(false);
                        EntityVersion.Match(ifMatch, existing.Version);
                        if (!Input.IsNullish(Input.Get(input, "status")))
                        {
                            Input.Choice(Input.Get(input, "status"), "status", ["cancelled"]);
                            return await cancelClass.ExecuteAsync(existing, session.BranchId, ct).ConfigureAwait(false);
                        }

                        if (Input.Get(input, "attendance") is { ValueKind: not JsonValueKind.Null } attendance)
                        {
                            return await markAttendance.ExecuteAsync(existing, attendance, session.BranchId, ct).ConfigureAwait(false);
                        }
                    }

                    var name = Input.IsNullish(Input.Get(input, "name")) && existing is not null
                        ? existing.Name
                        : Input.RequiredString(Input.Get(input, "name"), "name");
                    var trainerId = Input.IsNullish(Input.Get(input, "trainerId"))
                        ? existing?.TrainerId
                        : Input.Optional(Input.Get(input, "trainerId"), "trainerId", 64);
                    var startsAt = Input.IsNullish(Input.Get(input, "startsAt")) && existing is not null
                        ? JsTimestamp.Format(existing.StartsAt)
                        : Input.Instant(Input.Get(input, "startsAt"), "startsAt");
                    var endsAt = Input.IsNullish(Input.Get(input, "endsAt")) && existing is not null
                        ? JsTimestamp.Format(existing.EndsAt)
                        : Input.Instant(Input.Get(input, "endsAt"), "endsAt");
                    if (string.CompareOrdinal(endsAt, startsAt) <= 0)
                    {
                        throw Problem.Invalid("Class must end after it starts.");
                    }

                    var capacity = Input.IsNullish(Input.Get(input, "capacity")) && existing is not null
                        ? existing.Capacity
                        : (int)Input.WholeNumber(Input.Get(input, "capacity"), "capacity", 1, int.MaxValue);
                    if (trainerId is not null && !await store.TrainerExistsAsync(trainerId, session.BranchId, ct).ConfigureAwait(false))
                    {
                        throw Problem.Missing("Trainer not found.");
                    }

                    var options = ClassDelivery.Read(
                        Fallback(input, "deliveryMode", existing?.DeliveryMode ?? "in_person"),
                        Fallback(input, "meetingUrl", existing?.MeetingUrl),
                        Fallback(input, "location", existing?.Location));
                    var record = new ClassRecord(
                        existing?.Id ?? ForgeId.New("cls"), name, trainerId, JsTimestamp.Parse(startsAt), JsTimestamp.Parse(endsAt), capacity,
                        existing?.Status ?? "scheduled", (existing?.Version ?? 0) + 1, options.DeliveryMode, options.MeetingUrl, options.Location);

                    if (existing is not null)
                    {
                        if (capacity < existing.Capacity && await store.BookedAboveAsync(existing.Id, capacity, ct).ConfigureAwait(false))
                        {
                            throw Problem.Conflict("Capacity is below the number of current bookings.");
                        }

                        await store.UpdateAsync(record, ct).ConfigureAwait(false);
                        var now = clock.GetCurrentInstant();
                        // Free seats go to the waitlist first; any save fills them, which also repairs a stale waitlist.
                        if (record.Status == "scheduled" && record.StartsAt > now)
                        {
                            var booked = await store.BookedCountAsync(existing.Id, ct).ConfigureAwait(false);
                            var branch = await branches.CurrentAsync(ct).ConfigureAwait(false);
                            await WaitlistPromotion.PromoteAsync(store, audit, branch, existing.Id, record.StartsAt, now, capacity - booked, ct)
                                .ConfigureAwait(false);
                        }
                    }
                    else
                    {
                        await store.InsertAsync(record, session.BranchId, session.UserId, clock.GetCurrentInstant(), ct).ConfigureAwait(false);
                    }

                    await audit.WriteAsync(existing is null ? "class.created" : "class.updated", "class", record.Id, cancellationToken: ct)
                        .ConfigureAwait(false);
                    return new ClassItem(
                        record.Id, name, trainerId, startsAt, endsAt, capacity, record.Status, record.Version, options.DeliveryMode, options.MeetingUrl,
                        options.Location);
                },
                cancellationToken)
            .ConfigureAwait(false);
    }

    /// <summary><c>input.x ?? existing.x</c>: a missing or null field falls back to the stored value.</summary>
    private static JsonElement? Fallback(JsonElement input, string field, string? stored)
    {
        var value = Input.Get(input, field);
        return Input.IsNullish(value) ? JsonSerializer.SerializeToElement(stored) : value;
    }
}
