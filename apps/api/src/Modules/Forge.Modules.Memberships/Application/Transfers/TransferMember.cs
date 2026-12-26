using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Memberships.Application.Lifecycle;
using Forge.Modules.Memberships.Application.Writes;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;
using NodaTime.Text;

namespace Forge.Modules.Memberships.Application.Transfers;

/// <summary>
/// WF-15 (member-transfer.ts): moves a member to another branch. The new branch gets a member record and the rest of each
/// running or upcoming plan, at no charge; the old record keeps its invoices, payments and visits and is marked as left.
/// A closed branch may move its members out, but not in.
/// </summary>
public sealed class TransferMember(
    ICurrentSession currentSession,
    IBranchDirectory branches,
    IMemberRecords members,
    ITransferStore store,
    IMembershipStore memberships,
    IMembershipLifecycleStore lifecycle,
    ReconcileMember reconcile,
    CancelMembership cancelMembership,
    IIdempotencyService idempotency,
    IAuditWriter audit,
    IMemberBiometricSync biometrics,
    IClock clock)
{
    public async Task<IdempotentResponse> ExecuteAsync(string memberId, JsonElement input, string? idempotencyKey, string path, CancellationToken cancellationToken)
    {
        Input.RequireObject(input);
        var targetId = Input.RequiredString(Input.Get(input, "branchId"), "branchId", 64);
        var reason = Input.RequiredString(Input.Get(input, "reason"), "reason", 300);
        var from = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        string? moved = null;
        var response = await idempotency.ExecuteAsync(
            idempotencyKey,
            "POST",
            path,
            input,
            async ct =>
            {
                var member = await members.FindAsync(memberId, forUpdate: true, active: true, ct).ConfigureAwait(false);
                var result = await MoveAsync(from, targetId, member, reason, ct).ConfigureAwait(false);
                moved = member.Id;
                return new IdempotentResponse(201, result);
            },
            cancellationToken).ConfigureAwait(false);
        if (moved is not null)
        {
            await biometrics.SyncBestEffortAsync(moved, cancellationToken).ConfigureAwait(false);
        }

        return response;
    }

    private async Task<MemberTransferred> MoveAsync(BranchInfo from, string targetId, MemberRecord member, string reason, CancellationToken ct)
    {
        if (targetId == from.Id)
        {
            throw Problem.Invalid("Choose a different branch.");
        }

        var actor = currentSession.Require();
        var to = await store.TargetAsync(targetId, ct).ConfigureAwait(false) ?? throw Problem.Invalid("The branch to move to was not found.");
        if (to.Closed)
        {
            throw Problem.Conflict($"{to.Name} is closed and takes no new members.", ProblemCodes.BranchClosed);
        }

        if (member.Status == "inactive")
        {
            throw Refuse("This member has left the gym. Bring them back before moving them.");
        }

        var now = clock.GetCurrentInstant();
        var today = GymCalendar.ParseDate(GymCalendar.GymDay(from.TimeZone, now));
        await reconcile.ExecuteAsync(from.Id, member.Id, today, from.TimeZone, ct).ConfigureAwait(false);
        RequireSettled(await store.OpenBusinessAsync(from.Id, member.Id, ct).ConfigureAwait(false));
        var live = await store.LiveMembershipsAsync(from.Id, member.Id, to.Id, ct).ConfigureAwait(false);
        if (live.Any(s => s.Frozen))
        {
            throw Refuse("End or call off the member's freeze before moving them.");
        }

        if (live.FirstOrDefault(s => s.TargetVersionId is null) is { } unmatched)
        {
            throw Refuse($"{to.Name} has no active plan named \"{unmatched.PlanName}\". Add it there first.");
        }

        var record = await members.MoveToBranchAsync(member, to.Id, today, ct).ConfigureAwait(false);
        var arrival = GymCalendar.ParseDate(GymCalendar.GymDay(to.TimeZone, now));
        var moved = new List<MembershipSummary>();
        foreach (var s in live)
        {
            await cancelMembership.ExecuteAsync(from.Id, s.Id, today, now, actor.UserId, ct).ConfigureAwait(false);
            var start = LocalDate.Max(s.StartDate, arrival);
            if (s.EndDate >= start)
            {
                moved.Add(await ContinueAsync(to, record.Id, s, start, start > arrival ? "scheduled" : "active", now, ct).ConfigureAwait(false));
            }
        }

        await audit.WriteAsync(
            "member.transferred_out", "member", member.Id,
            new Dictionary<string, object?> { ["toBranchId"] = to.Id, ["toMemberId"] = record.Id, ["reason"] = reason }, cancellationToken: ct).ConfigureAwait(false);
        await audit.WriteAsync(
            "member.transferred_in", "member", record.Id,
            new Dictionary<string, object?> { ["fromBranchId"] = from.Id, ["fromMemberId"] = member.Id },
            new AuditActor(actor.UserId, actor.Role, to.Id), ct).ConfigureAwait(false);
        return new MemberTransferred(member.Id, record.Id, record.MemberCode, to.Id, to.Name, moved);
    }

    /// <summary>The rest of a membership, in the new branch and already paid for.</summary>
    private async Task<MembershipSummary> ContinueAsync(
        TransferTarget to, string memberId, LiveMembership old, LocalDate start, string status, Instant now, CancellationToken ct)
    {
        var actor = currentSession.Require();
        var id = ForgeId.New("ms");
        await memberships.InsertAsync(
            new NewMembership(id, to.Id, memberId, old.TargetVersionId!, start, old.EndDate, status, 0, to.Currency, null, actor.UserId, now), ct).ConfigureAwait(false);
        if (old.CancelEffectiveDate is { } effective)
        {
            await memberships.ScheduleCancelAsync(id, effective, ct).ConfigureAwait(false);
        }

        var payload = JsonSerializer.Serialize(new Dictionary<string, string> { ["transferredFromMembershipId"] = old.Id });
        await lifecycle.AppendEventAsync(to.Id, id, "created", start, actor.UserId, payload, now, ct).ConfigureAwait(false);
        return new MembershipSummary(id, LocalDatePattern.Iso.Format(start), LocalDatePattern.Iso.Format(old.EndDate), status);
    }

    /// <summary>Money and open requests stay with the old branch, so they are settled there first.</summary>
    private static void RequireSettled(OpenBusiness open)
    {
        if (open.DueMinor > 0)
        {
            throw Refuse("Settle the member's unpaid invoices before moving them.");
        }

        if (open.CreditMinor > 0)
        {
            throw Refuse("Use or refund the member's unallocated credit before moving them.");
        }

        if (open.DeletionRequested)
        {
            throw Refuse("Decide the member's deletion request before moving them.");
        }

        if (open.Suspended)
        {
            throw Refuse("Lift the member's suspension before moving them.");
        }
    }

    private static ForgeProblemException Refuse(string message) => Problem.Conflict(message, "transfer-not-allowed");
}
