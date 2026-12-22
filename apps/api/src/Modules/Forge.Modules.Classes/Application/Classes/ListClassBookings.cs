using Forge.Application.Abstractions;
using Forge.SharedKernel.Common;

namespace Forge.Modules.Classes.Application.Classes;

/// <summary><c>GET /classes/{id}/bookings</c> (any signed-in role): queue order, at most 500; members see only their own bookings.</summary>
public sealed class ListClassBookings(ICurrentSession currentSession, IClassStore store)
{
    public async Task<BookingList> ExecuteAsync(string id, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        var record = await ClassAccess.RequireAsync(store, id, session.BranchId, forUpdate: false, cancellationToken).ConfigureAwait(false);
        ClassAccess.EnsureVisible(session, record);
        var items = await store.BookingsAsync(session.BranchId, record.Id, session.Role == Roles.Member, session.MemberId, cancellationToken)
            .ConfigureAwait(false);
        return new BookingList(items);
    }
}
