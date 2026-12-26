using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Portal.Application;

/// <summary>The member self-service portal and the trainer portal, both read from <c>GET /portal</c>.</summary>
public sealed class Portals(
    ICurrentSession currentSession,
    HealthMembers healthMembers,
    IBranchDirectory branches,
    IMemberAccessStatusReader accessStatuses,
    IPortalStore store,
    IRequestThrottle throttle,
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    IClock clock)
{
    public sealed record Export(string FileName, IReadOnlyList<IReadOnlyList<object?>> Rows);

    public async Task<PortalHome> HomeAsync(CancellationToken cancellationToken) =>
        currentSession.Require().Role == Roles.Trainer
            ? new PortalHome(null, await TrainerAsync(cancellationToken).ConfigureAwait(false))
            : new PortalHome(await MemberAsync(cancellationToken).ConfigureAwait(false), null);

    private async Task<MemberPortal> MemberAsync(CancellationToken cancellationToken)
    {
        var m = await healthMembers.OwnAsync(lockRow: false, cancellationToken).ConfigureAwait(false);
        var b = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var invoices = await store.InvoicesAsync(b.Id, m.Id, cancellationToken).ConfigureAwait(false);
        var attendance = await store.RecentAttendanceAsync(b.Id, m.Id, cancellationToken).ConfigureAwait(false);
        var bookings = await store.UpcomingBookingsAsync(b.Id, m.Id, cancellationToken).ConfigureAwait(false);
        var announcements = await store.MemberAnnouncementsAsync(b.Id, cancellationToken).ConfigureAwait(false);
        var today = GymCalendar.ParseDate(GymCalendar.GymDay(b.TimeZone, clock.GetCurrentInstant()));
        var access = await accessStatuses.GetAsync(b.Id, [m.Id], today, cancellationToken).ConfigureAwait(false);
        var memberships = await store.MembershipsAsync(m.BranchId, m.Id, cancellationToken).ConfigureAwait(false);
        return new MemberPortal(
            new PortalMember(m.Id, m.MemberCode, m.FirstName, m.LastName, m.Phone, m.Email, access.GetValueOrDefault(m.Id, "none"), b.Currency),
            memberships,
            invoices,
            attendance,
            [.. bookings.Select(x => new PortalBooking(
                x.Id, x.ClassId, x.ClassName, JsTimestamp.Format(x.StartsAt), x.Status, x.DeliveryMode, x.MeetingUrl, x.Location))],
            announcements,
            b.TimeZone);
    }

    public async Task<Export> ExportAsync(CancellationToken cancellationToken)
    {
        await throttle.HitAsync("portal-export", currentSession.Require().UserId, 10, ThrottleScope.Global, cancellationToken).ConfigureAwait(false);
        var m = await healthMembers.OwnAsync(lockRow: false, cancellationToken).ConfigureAwait(false);
        await audit.WriteAsync("portal.member_exported", "member", m.Id, cancellationToken: cancellationToken).ConfigureAwait(false);
        return new Export(
            $"forge-my-data-{m.MemberCode}.csv",
            [
                ["member_code", "first_name", "last_name", "phone", "email", "status"],
                [m.MemberCode, m.FirstName, m.LastName, m.Phone, m.Email, m.Status],
            ]);
    }

    /// <summary>
    /// Files a deletion request, or returns the member's pending one (audit F-10, owner decision): <c>Created</c> is false
    /// when nothing new was written.
    /// </summary>
    public async Task<(DeletionRequested Request, bool Created)> RequestDeletionAsync(JsonElement input, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        Input.RequireObject(input);
        var reason = Input.RequiredString(Input.Get(input, "reason"), "reason", 500);
        return await unitOfWork.InTransactionAsync(
                async ct =>
                {
                    var m = await healthMembers.OwnAsync(lockRow: true, ct).ConfigureAwait(false);
                    var pending = await store.PendingDeletionRequestAsync(session.BranchId, m.Id, ct).ConfigureAwait(false);
                    if (pending is not null)
                    {
                        return (new DeletionRequested(pending, "pending"), false);
                    }

                    var id = ForgeId.New("dsr");
                    await store.InsertDeletionRequestAsync(id, session.BranchId, m.Id, session.UserId, reason, clock.GetCurrentInstant(), ct)
                        .ConfigureAwait(false);
                    await audit.WriteAsync("member.deletion_requested", "member", m.Id, cancellationToken: ct).ConfigureAwait(false);
                    return (new DeletionRequested(id, "pending"), true);
                },
                cancellationToken)
            .ConfigureAwait(false);
    }

    private async Task<TrainerPortal> TrainerAsync(CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        if (session.Role != Roles.Trainer || string.IsNullOrEmpty(session.TrainerId))
        {
            throw Problem.Forbidden("Trainer portal requires a linked Trainer account.");
        }

        var trainerId = session.TrainerId;
        var members = await store.AssignedMembersAsync(session.BranchId, trainerId, cancellationToken).ConfigureAwait(false);
        var classes = await store.UpcomingClassesAsync(session.BranchId, trainerId, cancellationToken).ConfigureAwait(false);
        var tasks = await store.MaintenanceTasksAsync(session.BranchId, session.UserId, cancellationToken).ConfigureAwait(false);
        var announcements = await store.TrainerAnnouncementsAsync(session.BranchId, cancellationToken).ConfigureAwait(false);
        var b = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);

        // The BFF built these lists with jsonb_agg, so timestamps keep PostgreSQL's JSON rendering.
        return new TrainerPortal(
            trainerId,
            members,
            [.. classes.Select(c => new TrainerClass(
                c.Id, c.Name, PgJsonTimestamp.Format(c.StartsAt), PgJsonTimestamp.Format(c.EndsAt), c.Capacity, c.DeliveryMode, c.MeetingUrl, c.Location,
                c.Status))],
            tasks,
            announcements,
            b.TimeZone);
    }
}
