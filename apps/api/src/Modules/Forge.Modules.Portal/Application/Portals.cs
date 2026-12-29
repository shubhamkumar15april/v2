using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Application.Rules;
using Forge.SharedKernel.Access;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Portal.Application;

/// <summary>The member self-service portal and the trainer portal, both read from <c>GET /portal</c>.</summary>
public sealed class Portals(
    ICurrentSession currentSession,
    HealthMembers healthMembers,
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
        var session = currentSession.Require();
        var lists = await store.MemberPortalAsync(session.BranchId, m.Id, cancellationToken).ConfigureAwait(false);
        var today = GymCalendar.ParseDate(GymCalendar.GymDay(session.BranchTimeZone, clock.GetCurrentInstant()));
        var access = await accessStatuses.GetAsync(session.BranchId, [m.Id], today, cancellationToken).ConfigureAwait(false);
        return new MemberPortal(
            new PortalMember(m.Id, m.MemberCode, m.FirstName, m.LastName, m.Phone, m.Email, access.GetValueOrDefault(m.Id, "none"), session.BranchCurrency),
            lists.Memberships,
            lists.Invoices,
            lists.RecentAttendance,
            [.. lists.UpcomingBookings.Select(x => new PortalBooking(
                x.Id, x.ClassId, x.ClassName, JsTimestamp.Format(Instant.FromDateTimeOffset(x.StartsAt)), x.Status, x.DeliveryMode, x.MeetingUrl, x.Location))],
            lists.Announcements,
            session.BranchTimeZone);
    }

    public async Task<Export> ExportAsync(CancellationToken cancellationToken)
    {
        await throttle.HitAsync("portal-export", currentSession.Require().UserId, 10, ThrottleScope.Global, cancellationToken).ConfigureAwait(false);
        var m = await healthMembers.OwnAsync(lockRow: false, cancellationToken).ConfigureAwait(false);
        await audit.WriteAsync("portal.member_exported", "member", m.Id, cancellationToken: cancellationToken).ConfigureAwait(false);
        return new Export(
            $"forge-my-data-{m.MemberCode}.csv",
            [
                MemberRules.PersonalDataColumns,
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
        if (!session.Can(Permissions.HealthRecord) || string.IsNullOrEmpty(session.TrainerId))
        {
            throw Problem.Forbidden("Trainer portal requires a linked Trainer account.");
        }

        var lists = await store.TrainerPortalAsync(session.BranchId, session.TrainerId, session.UserId, cancellationToken).ConfigureAwait(false);

        // The BFF built these lists with jsonb_agg, so timestamps keep PostgreSQL's JSON rendering.
        return new TrainerPortal(
            session.TrainerId,
            lists.AssignedMembers,
            [.. lists.UpcomingClasses.Select(c => new TrainerClass(
                c.Id, c.Name, PgJsonTimestamp.Format(Instant.FromDateTimeOffset(c.StartsAt)), PgJsonTimestamp.Format(Instant.FromDateTimeOffset(c.EndsAt)), c.Capacity, c.DeliveryMode, c.MeetingUrl, c.Location,
                c.Status))],
            lists.MaintenanceTasks,
            lists.Announcements,
            session.BranchTimeZone);
    }
}
