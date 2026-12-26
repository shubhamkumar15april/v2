using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Classes.Application.Attendance;

/// <summary>
/// <c>POST /check-ins/{id}/check-out</c> (desk, WF-26): one append-only check-out row per check-in. A second one is
/// refused with 409 <c>already-checked-out</c>.
/// </summary>
public sealed class CheckOut(ICurrentSession currentSession, IUnitOfWork unitOfWork, IAttendanceStore store, IAuditWriter audit, IClock clock)
{
    public Task<CheckedOut> ExecuteAsync(string attendanceId, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        return unitOfWork.InTransactionAsync(
            async ct =>
            {
                var checkIn = await store.CheckInAsync(session.BranchId, attendanceId, ct).ConfigureAwait(false)
                    ?? throw Problem.Missing("Check-in not found.");
                var now = clock.GetCurrentInstant();
                if (now <= checkIn.CheckedInAt)
                {
                    throw Problem.Conflict("Check-out must be after the check-in time.");
                }

                if (!await store.RecordCheckOutAsync(session.BranchId, checkIn.Id, now, session.UserId, ct).ConfigureAwait(false))
                {
                    throw Problem.Conflict("Member is already checked out.", "already-checked-out");
                }

                await audit.WriteAsync(
                    "attendance.checked_out", "attendance", checkIn.Id, new Dictionary<string, object?> { ["memberId"] = checkIn.MemberId }, cancellationToken: ct)
                    .ConfigureAwait(false);
                return new CheckedOut(checkIn.Id, checkIn.MemberId, JsTimestamp.Format(checkIn.CheckedInAt), JsTimestamp.Format(now));
            },
            cancellationToken);
    }
}
