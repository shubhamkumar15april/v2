using Forge.Application.Abstractions;
using Forge.SharedKernel.Common;

namespace Forge.Modules.Classes.Application.Classes;

/// <summary><c>GET /classes/{id}</c> (any signed-in role): trainers only their own; members get the meeting link only
/// when booked, and see only their own bookings.</summary>
public sealed class GetClass(ICurrentSession currentSession, IClassStore store)
{
    public async Task<ClassDetail> ExecuteAsync(string id, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        var record = await ClassAccess.RequireAsync(store, id, session.BranchId, forUpdate: false, cancellationToken).ConfigureAwait(false);
        ClassAccess.EnsureVisible(session, record);
        var meetingUrl = record.MeetingUrl;
        if (session.Role == Roles.Member)
        {
            var booked = session.MemberId is not null
                && await store.MemberBookedAsync(session.BranchId, record.Id, session.MemberId, cancellationToken).ConfigureAwait(false);
            if (!booked)
            {
                meetingUrl = null;
            }
        }

        var bookings = await store.BookingsAsync(session.BranchId, record.Id, session.Role == Roles.Member, session.MemberId, cancellationToken)
            .ConfigureAwait(false);
        var item = ClassAccess.ToItem(record, meetingUrl);
        return new ClassDetail(
            item.Id, item.Name, item.TrainerId, item.StartsAt, item.EndsAt, item.Capacity, item.Status, item.Version, item.DeliveryMode,
            item.MeetingUrl, item.Location, bookings);
    }
}
