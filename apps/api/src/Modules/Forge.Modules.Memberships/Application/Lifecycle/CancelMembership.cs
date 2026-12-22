using Forge.Application.Abstractions;
using Forge.SharedKernel.Common;
using NodaTime;

namespace Forge.Modules.Memberships.Application.Lifecycle;

/// <summary>
/// <c>forge.cancel_membership(branch, membership, effective, cutoff, actor)</c>: closes an open membership at
/// <c>greatest(start, least(end, effective))</c>, cancels its scheduled/active freezes and the member's bookings for
/// classes starting at or after the cutoff on days no other live membership of the member covers, and records a
/// <c>cancelled</c> event. Returns null when it was not open.
/// </summary>
public sealed class CancelMembership(IUnitOfWork unitOfWork, IMembershipLifecycleStore store, IClock clock)
{
    public Task<LocalDate?> ExecuteAsync(string branchId, string membershipId, LocalDate effective, Instant bookingCutoff, string? actorUserId, CancellationToken cancellationToken) =>
        unitOfWork.InTransactionAsync(
            async ct =>
            {
                var now = clock.GetCurrentInstant();
                var end = await store.CancelAsync(branchId, membershipId, effective, bookingCutoff, now, ct).ConfigureAwait(false);
                if (end is not null)
                {
                    await store.AppendEventAsync(branchId, membershipId, "cancelled", effective, actorUserId, now, ct).ConfigureAwait(false);
                }

                return end;
            },
            cancellationToken);

    /// <summary><c>day::timestamp AT TIME ZONE zone</c>: the branch's midnight at the start of <paramref name="day"/>.</summary>
    public static Instant BranchMidnight(LocalDate day, string timeZone) =>
        GymCalendar.Zone(timeZone).AtLeniently(day.AtMidnight()).ToInstant();
}
