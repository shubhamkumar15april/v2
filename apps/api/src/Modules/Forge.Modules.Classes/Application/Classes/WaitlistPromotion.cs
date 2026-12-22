using Forge.Application.Abstractions;
using Forge.SharedKernel.Common;
using NodaTime;

namespace Forge.Modules.Classes.Application.Classes;

/// <summary>
/// <c>promoteWaitlist()</c>: moves up to <c>seats</c> eligible waitlisted bookings to booked, in waitlist
/// order. Ineligible entries met on the way (anonymized, or no cover for the class day) are closed as skipped.
/// </summary>
internal static class WaitlistPromotion
{
    public static async Task<IReadOnlyList<string>> PromoteAsync(
        IClassStore store, IAuditWriter audit, BranchInfo branch, string classId, Instant startsAt, Instant now, int seats, CancellationToken ct)
    {
        var promoted = new List<string>();
        if (seats <= 0)
        {
            return promoted;
        }

        var candidates = await store.WaitlistAsync(branch.Id, classId, GymCalendar.GymDay(branch.TimeZone, startsAt), GymCalendar.GymDay(branch.TimeZone, now), ct)
            .ConfigureAwait(false);
        foreach (var next in candidates)
        {
            if (promoted.Count >= seats)
            {
                break;
            }

            if (next.Eligible)
            {
                await store.PromoteAsync(next.Id, ct).ConfigureAwait(false);
                await audit.WriteAsync("booking.waitlist_promoted", "booking", next.Id, cancellationToken: ct).ConfigureAwait(false);
                promoted.Add(next.Id);
                continue;
            }

            await store.SkipAsync(next.Id, next.Anonymized ? "Member anonymized" : "No eligible membership covering class date", ct).ConfigureAwait(false);
            await audit.WriteAsync("booking.waitlist_skipped", "booking", next.Id, cancellationToken: ct).ConfigureAwait(false);
        }

        return promoted;
    }
}
