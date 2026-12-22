using Forge.Application.Abstractions;
using Forge.Modules.Classes.Domain;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Classes.Application.Classes;

/// <summary>
/// <c>POST /bookings/{id}/cancel</c> (desk): cancels a booked or waitlisted booking (late when under two hours before the
/// start). Freeing a booked seat on a future scheduled class promotes the first eligible waitlisted member; members
/// ahead of them who are anonymized or lack cover for the class day are skipped.
/// </summary>
public sealed class CancelBooking(ICurrentSession currentSession, IBranchDirectory branches, IUnitOfWork unitOfWork, IClassStore store, IAuditWriter audit, IClock clock)
{
    private const string NotFound = "Booking not found.";

    public async Task<BookingCancelled> ExecuteAsync(string id, CancellationToken cancellationToken)
    {
        currentSession.Require();
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        return await unitOfWork.InTransactionAsync(
                async ct =>
                {
                    var classId = await store.BookingClassIdAsync(id, branch.Id, ct).ConfigureAwait(false) ?? throw Problem.Missing(NotFound);
                    var gymClass = await ClassAccess.RequireAsync(store, classId, branch.Id, forUpdate: true, ct).ConfigureAwait(false);
                    var booking = await store.LockBookingAsync(id, branch.Id, ct).ConfigureAwait(false) ?? throw Problem.Missing(NotFound);
                    if (booking.Status is not ("booked" or "waitlisted"))
                    {
                        throw Problem.Conflict("Booking is already closed.");
                    }

                    var now = clock.GetCurrentInstant();
                    var lateCancel = gymClass.StartsAt - now < ClassRules.LateCancelWindow;
                    await store.CancelBookingAsync(booking.Id, lateCancel, ct).ConfigureAwait(false);
                    await audit.WriteAsync(
                            "booking.cancelled", "booking", booking.Id, new Dictionary<string, object?> { ["lateCancel"] = lateCancel }, cancellationToken: ct)
                        .ConfigureAwait(false);

                    string? promoted = null;
                    if (booking.Status == "booked" && gymClass.Status == "scheduled" && gymClass.StartsAt > clock.GetCurrentInstant())
                    {
                        var ids = await WaitlistPromotion.PromoteAsync(store, audit, branch, gymClass.Id, gymClass.StartsAt, now, 1, ct).ConfigureAwait(false);
                        promoted = ids.Count > 0 ? ids[0] : null;
                    }

                    return new BookingCancelled(booking.Id, "cancelled", lateCancel, promoted);
                },
                cancellationToken)
            .ConfigureAwait(false);
    }
}
