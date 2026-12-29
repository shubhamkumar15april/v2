using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Access;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Classes.Application.FrontDesk;

/// <summary>
/// <c>POST /check-ins</c> (desk; with an <c>overrideReason</c>, management only): reconciles the member's memberships,
/// rejects a check-in inside the branch's duplicate window (409 <c>duplicate-checkin</c>) and, unless overridden, a member
/// without access today (403 <c>no-active-membership</c>), then records the attendance row. Overrides are audited.
/// </summary>
public sealed class CheckIn(
    ICurrentSession currentSession,
    IBranchDirectory branches,
    IMemberRecords members,
    IMemberLifecycle lifecycle,
    IMemberAccessStatusReader access,
    IUnitOfWork unitOfWork,
    IFrontDeskStore store,
    IAuditWriter audit,
    IClock clock)
{
    public async Task<CheckInRecorded> ExecuteAsync(JsonElement input, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        Input.RequireObject(input);
        var overrideReason = Input.Get(input, "overrideReason");
        var overrideAccess = !Input.IsNullish(overrideReason);
        if (overrideAccess && !session.Can(Permissions.AttendanceOverride))
        {
            throw Problem.Forbidden();
        }

        var memberId = Input.RequiredString(Input.Get(input, "memberId"), "memberId", 64);
        var reason = overrideAccess ? Input.RequiredString(overrideReason, "reason", 300) : null;
        var source = Input.Get(input, "source");
        if (!overrideAccess && !Input.IsNullish(source) && !(source is { ValueKind: JsonValueKind.String } desk && desk.GetString() == "desk"))
        {
            throw Problem.Invalid("Standard check-in source must be 'desk'.");
        }

        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var now = clock.GetCurrentInstant();
        var today = GymCalendar.GymDay(branch.TimeZone, now);
        return await unitOfWork.InTransactionAsync(
                async ct =>
                {
                    var member = await members.FindAsync(memberId, forUpdate: true, active: false, ct).ConfigureAwait(false);
                    if (member.Status == "anonymized")
                    {
                        throw Problem.Conflict("Anonymized members cannot check in.");
                    }

                    await lifecycle.ReconcileAsync(branch.Id, memberId, GymCalendar.ParseDate(today), branch.TimeZone, ct).ConfigureAwait(false);
                    var statuses = await access.GetAsync(branch.Id, [memberId], GymCalendar.ParseDate(today), ct).ConfigureAwait(false);
                    var active = statuses.TryGetValue(memberId, out var status) && status == "active";
                    var id = ForgeId.New("att");
                    var savedAs = overrideAccess ? "manual_override" : "desk";
                    var outcome = await store.SaveCheckInAsync(
                            new NewCheckIn(id, branch.Id, memberId, today, now, savedAs, reason, session.UserId, active || overrideAccess), ct)
                        .ConfigureAwait(false);
                    if (outcome.Suspended)
                    {
                        // Undoes the reconcile above too: a refusal rolls the whole transaction back.
                        throw new ForgeProblemException(403, "member-suspended", "Member is suspended.");
                    }

                    if (outcome.Duplicate is { } prior)
                    {
                        throw new ForgeProblemException(
                            409, "duplicate-checkin", $"Duplicate check-in rejected. Prior check-in at {JsTimestamp.Format(prior)}.");
                    }

                    if (!active && !overrideAccess)
                    {
                        throw new ForgeProblemException(403, "no-active-membership", "Member does not have an active membership covering today.");
                    }

                    var result = new CheckInRecorded(
                        id, memberId, JsTimestamp.Format(now), today, savedAs, active ? "active" : "override", outcome.Amount, branch.Currency);
                    if (overrideAccess)
                    {
                        await audit.WriteAsync(
                                "attendance.manual_override", "attendance", result.Id, new Dictionary<string, object?> { ["memberId"] = memberId },
                                cancellationToken: ct)
                            .ConfigureAwait(false);
                    }

                    return result;
                },
                cancellationToken)
            .ConfigureAwait(false);
    }
}
