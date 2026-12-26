using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Memberships.Application.Writes;

public sealed record AutoRenewed(string MembershipId, string NewMembershipId, string InvoiceNumber);

public sealed record AutoRenewSkipped(string MembershipId, string Reason);

/// <summary><c>POST /renewals/auto-run</c>.</summary>
public sealed record AutoRenewRun(string GymDay, IReadOnlyList<AutoRenewed> Renewed, IReadOnlyList<AutoRenewSkipped> Skipped);

public sealed record AutoRenewState(string Id, string Status, bool AutoRenew);

/// <summary>A membership due for auto-renewal; the plan version is null when its plan is archived.</summary>
public sealed record AutoRenewCandidate(string Id, string MemberId, LocalDate EndDate, string? PlanVersionId);

/// <summary>Auto-renew rows (memberships.ts and renewals.ts SQL).</summary>
public interface IAutoRenewStore
{
    Task<AutoRenewState?> LockAsync(string branchId, string membershipId, CancellationToken cancellationToken);

    Task SetAsync(string membershipId, bool autoRenew, CancellationToken cancellationToken);

    /// <summary>
    /// Auto-renew memberships ending inside the branch's renewal window that are not cancelled, not renewed yet and whose
    /// member is not suspended, soonest first (100 at most), with the latest version of the same plan.
    /// </summary>
    Task<IReadOnlyList<AutoRenewCandidate>> DueAsync(string branchId, LocalDate today, CancellationToken cancellationToken);

    /// <summary>Open branches with an auto-renew membership inside the renewal window.</summary>
    Task<IReadOnlyList<string>> BranchesDueAsync(CancellationToken cancellationToken);
}

/// <summary>
/// Recurring renewals (WF-18): the flag on a membership (memberships.ts) and the run that renews due ones
/// (renewals.ts). The run creates the next membership and its open invoice. Forge stores no cards, so nothing is
/// charged. The hourly job (<see cref="AutoRenewTask"/>) runs it; management can also start it by hand. It is safe to
/// repeat: a renewed membership is never renewed twice.
/// </summary>
public sealed class AutoRenewals(
    ICurrentSession currentSession,
    IBranchDirectory branches,
    IAutoRenewStore store,
    MembershipWrites memberships,
    IMemberBiometricSync biometrics,
    IRequestThrottle throttle,
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    IClock clock)
{
    public Task<MembershipChanged> SetAsync(string membershipId, JsonElement input, CancellationToken cancellationToken)
    {
        if (Input.Get(input, "autoRenew") is not { ValueKind: JsonValueKind.True or JsonValueKind.False } value)
        {
            throw Problem.Invalid("autoRenew must be true or false.");
        }

        var autoRenew = value.GetBoolean();
        var actor = currentSession.Require();
        return unitOfWork.InTransactionAsync(
            async ct =>
            {
                var membership = await store.LockAsync(actor.BranchId, membershipId, ct).ConfigureAwait(false) ?? throw Problem.Missing("Membership not found.");
                if (autoRenew && membership.Status is ("cancelled" or "expired"))
                {
                    throw Problem.Conflict("Membership is already terminal.");
                }

                if (membership.AutoRenew != autoRenew)
                {
                    await store.SetAsync(membership.Id, autoRenew, ct).ConfigureAwait(false);
                    await audit.WriteAsync(
                        "membership.auto_renew", "membership", membership.Id, new Dictionary<string, object?> { ["autoRenew"] = autoRenew }, cancellationToken: ct)
                        .ConfigureAwait(false);
                }

                return await memberships.ChangedAsync(membership.Id, null, ct).ConfigureAwait(false);
            },
            cancellationToken);
    }

    public async Task<AutoRenewRun> RunAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow();
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        await throttle.HitAsync("renewals-auto-run", branch.Id, 10, ThrottleScope.Global, cancellationToken).ConfigureAwait(false);
        return await RenewDueAsync(branch, cancellationToken).ConfigureAwait(false);
    }

    /// <summary>Renews what is due in the branch, for the button and the job alike.</summary>
    internal async Task<AutoRenewRun> RenewDueAsync(BranchInfo branch, CancellationToken cancellationToken)
    {
        var today = GymCalendar.GymDay(branch.TimeZone, clock.GetCurrentInstant());
        var day = GymCalendar.ParseDate(today);
        var renewed = new List<AutoRenewed>();
        var skipped = new List<AutoRenewSkipped>();

        // One transaction per membership (capped at 100 a run), so one refusal does not undo the others.
        foreach (var candidate in await store.DueAsync(branch.Id, day, cancellationToken).ConfigureAwait(false))
        {
            if (candidate.PlanVersionId is null)
            {
                skipped.Add(new AutoRenewSkipped(candidate.Id, "The plan is archived."));
                continue;
            }

            try
            {
                renewed.Add(await memberships.RenewAutomaticallyAsync(branch, candidate, day, cancellationToken).ConfigureAwait(false));
            }
            catch (ForgeProblemException refusal)
            {
                skipped.Add(new AutoRenewSkipped(candidate.Id, refusal.Message));
                continue;
            }

            await biometrics.SyncBestEffortAsync(candidate.MemberId, cancellationToken).ConfigureAwait(false);
        }

        return new AutoRenewRun(today, renewed, skipped);
    }
}
