using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Classes.Application.Classes;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Classes.Application.FrontDesk;

/// <summary>
/// <c>POST /bookings</c> (desk, Idempotency-Key required): books a member on a scheduled class inside the branch's
/// booking window, or waitlists them when the class is full. A member who already holds an open booking gets it back
/// with 200. Cover is an active or scheduled membership on the class day.
/// </summary>
public sealed class CreateBooking(
    ICurrentSession currentSession,
    IBranchDirectory branches,
    IMemberRecords members,
    IMemberLifecycle lifecycle,
    IClassStore classes,
    IFrontDeskStore store,
    IIdempotencyService idempotency,
    IAuditWriter audit,
    IClock clock)
{
    private const int DefaultWindowDays = 14;

    public async Task<IdempotentResponse> ExecuteAsync(JsonElement input, string? idempotencyKey, string path, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        Input.RequireObject(input);
        var classId = Input.RequiredString(Input.Get(input, "classId"), "classId", 64);
        var memberId = Input.RequiredString(Input.Get(input, "memberId"), "memberId", 64);
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var today = GymCalendar.GymDay(branch.TimeZone, clock.GetCurrentInstant());
        return await idempotency.ExecuteAsync(
                idempotencyKey,
                "POST",
                path,
                input,
                async ct =>
                {
                    var member = await members.FindAsync(memberId, forUpdate: true, active: false, ct).ConfigureAwait(false);
                    if (member.Status == "anonymized")
                    {
                        throw Problem.Conflict("Anonymized members cannot book.");
                    }

                    if (await store.SuspendedAsync(branch.Id, member.Id, ct).ConfigureAwait(false))
                    {
                        throw new ForgeProblemException(403, "member-suspended", "Member is suspended.");
                    }

                    await lifecycle.ReconcileAsync(branch.Id, member.Id, GymCalendar.ParseDate(today), branch.TimeZone, ct).ConfigureAwait(false);
                    var gymClass = await ClassAccess.RequireAsync(classes, classId, branch.Id, forUpdate: true, ct).ConfigureAwait(false);
                    if (gymClass.Status != "scheduled")
                    {
                        throw Problem.Conflict("Class is cancelled.");
                    }

                    var window = WindowDays(await store.PoliciesAsync(branch.Id, ct).ConfigureAwait(false));
                    var classDay = GymCalendar.GymDay(branch.TimeZone, gymClass.StartsAt);
                    if (string.CompareOrdinal(classDay, today) < 0
                        || string.CompareOrdinal(classDay, GymCalendar.AddDays(today, window)) > 0
                        || gymClass.EndsAt <= clock.GetCurrentInstant())
                    {
                        throw Problem.Invalid($"Class booking is outside the allowed {window}-day window.");
                    }

                    if (await store.OpenBookingAsync(branch.Id, gymClass.Id, member.Id, ct).ConfigureAwait(false) is { } existing)
                    {
                        return new IdempotentResponse(200, existing);
                    }

                    if (!await store.CoveredAsync(branch.Id, member.Id, classDay, ct).ConfigureAwait(false))
                    {
                        throw Problem.Invalid("Member does not hold an active or scheduled membership covering the class date.");
                    }

                    var (booked, sequence) = await store.BookingCountsAsync(gymClass.Id, branch.Id, ct).ConfigureAwait(false);
                    var status = booked >= gymClass.Capacity ? "waitlisted" : "booked";
                    int? position = status == "waitlisted" ? sequence + 1 : null;
                    var booking = new BookingCreated(ForgeId.New("bkg"), gymClass.Id, member.Id, status, position);
                    await store.InsertBookingAsync(
                            booking.Id, branch.Id, gymClass.Id, member.Id, status, position, session.UserId, clock.GetCurrentInstant(), ct)
                        .ConfigureAwait(false);
                    await audit.WriteAsync("booking.created", "booking", booking.Id, new Dictionary<string, object?> { ["status"] = status }, cancellationToken: ct)
                        .ConfigureAwait(false);
                    return new IdempotentResponse(201, booking, $"/classes/{gymClass.Id}/bookings");
                },
                cancellationToken)
            .ConfigureAwait(false);
    }

    /// <summary><c>bookingWindowDays</c> from the branch policies when it is a whole number (clamped to 1–90), else 14.</summary>
    public static int WindowDays(string? policies)
    {
        if (policies is null)
        {
            return DefaultWindowDays;
        }

        try
        {
            using var document = JsonDocument.Parse(policies);
            if (document.RootElement.ValueKind == JsonValueKind.Object
                && document.RootElement.TryGetProperty("bookingWindowDays", out var value)
                && value.ValueKind == JsonValueKind.Number
                && value.TryGetDouble(out var days)
                && double.IsFinite(days)
                && Math.Floor(days) == days)
            {
                return (int)Math.Min(90, Math.Max(1, days));
            }
        }
        catch (JsonException)
        {
            // Fall back to the default window, as the BFF does.
        }

        return DefaultWindowDays;
    }
}
