using Forge.Application.Abstractions;
using Forge.Modules.Memberships.Domain;
using NodaTime;

namespace Forge.Modules.Memberships.Application.Lifecycle;

/// <summary>
/// <c>forge.reconcile_member(branch, member, today, zone)</c>: locks the member, plans every due transition up to
/// the given day with <see cref="MembershipLifecycle"/>, applies them, and returns how many were applied.
/// </summary>
public sealed class ReconcileMember(IUnitOfWork unitOfWork, IMembershipLifecycleStore store, IClock clock) : IMemberLifecycle
{
    public Task<int> ExecuteAsync(string branchId, string memberId, LocalDate today, string timeZone, CancellationToken cancellationToken) =>
        unitOfWork.InTransactionAsync(
            async ct =>
            {
                await store.LockMemberAsync(branchId, memberId, ct).ConfigureAwait(false);
                var state = await store.LoadAsync(branchId, memberId, ct).ConfigureAwait(false);
                var plan = MembershipLifecycle.Plan(state.Memberships, state.Freezes, today, state.GraceDays);
                var now = clock.GetCurrentInstant();
                foreach (var transition in plan)
                {
                    await ApplyAsync(branchId, transition, timeZone, now, ct).ConfigureAwait(false);
                }

                return plan.Count;
            },
            cancellationToken);

    Task<int> IMemberLifecycle.ReconcileAsync(string branchId, string memberId, LocalDate today, string timeZone, CancellationToken cancellationToken) =>
        ExecuteAsync(branchId, memberId, today, timeZone, cancellationToken);

    private async Task ApplyAsync(string branchId, LifecycleTransition transition, string timeZone, Instant now, CancellationToken ct)
    {
        switch (transition)
        {
            case CancelTransition cancel:
                var cutoff = CancelMembership.BranchMidnight(cancel.CutoffDay, timeZone);
                if (await store.CancelAsync(branchId, cancel.MembershipId, cancel.Effective, cutoff, now, ct).ConfigureAwait(false) is not null)
                {
                    await store.AppendEventAsync(branchId, cancel.MembershipId, "cancelled", cancel.Effective, null, now, ct).ConfigureAwait(false);
                }

                break;
            case ActivateTransition activate:
                await store.ActivateAsync(activate.MembershipId, ct).ConfigureAwait(false);
                await store.AppendEventAsync(branchId, activate.MembershipId, "activated", activate.EventDay, null, now, ct).ConfigureAwait(false);
                break;
            case FreezeTransition freeze:
                await store.FreezeAsync(freeze.MembershipId, freeze.FreezeId, freeze.RemainingDays, ct).ConfigureAwait(false);
                await store.AppendEventAsync(branchId, freeze.MembershipId, "frozen", freeze.EventDay, null, now, ct).ConfigureAwait(false);
                break;
            case ResumeTransition resume:
                await store.ResumeAsync(resume.MembershipId, resume.FreezeId, resume.ResumedOn, resume.NewEndDate, ct).ConfigureAwait(false);
                await store.AppendEventAsync(branchId, resume.MembershipId, "resumed", resume.ResumedOn, null, now, ct).ConfigureAwait(false);
                break;
            case ExpireTransition expire:
                await store.ExpireAsync(expire.MembershipId, ct).ConfigureAwait(false);
                await store.AppendEventAsync(branchId, expire.MembershipId, "expired", expire.EventDay, null, now, ct).ConfigureAwait(false);
                break;
            default:
                throw new InvalidOperationException($"Unknown lifecycle transition {transition.GetType().Name}.");
        }
    }
}
