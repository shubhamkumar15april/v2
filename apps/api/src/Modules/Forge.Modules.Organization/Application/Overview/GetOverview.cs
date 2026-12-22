using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Common;
using NodaTime;

namespace Forge.Modules.Organization.Application.Overview;

/// <summary>Today's counters for the branch (dashboard).</summary>
public sealed record OverviewCounts(
    int CheckInsToday,
    int DistinctCheckInsToday,
    int ActiveMembers,
    int FrozenMembers,
    int ClassesToday,
    int UnassignedClassesTodayCount,
    double OutstandingMinor,
    int OpenInvoicesCount,
    int RenewalsDueCount,
    int PlansCount,
    int OverdueMaintenanceCount,
    int FollowUpsDueTodayCount,
    int TotalBranches);

/// <summary>GET /overview response.</summary>
public sealed record OverviewResult(
    string BranchId,
    string BranchName,
    string GymDay,
    string Currency,
    int CheckInsToday,
    int DistinctCheckInsToday,
    int ActiveMembers,
    int FrozenMembers,
    int ClassesToday,
    int UnassignedClassesTodayCount,
    double OutstandingMinor,
    int OpenInvoicesCount,
    int RenewalsDueCount,
    int PlansCount,
    int OverdueMaintenanceCount,
    int FollowUpsDueTodayCount,
    int TotalBranches,
    string Limitations);

/// <summary>GET /overview (desk): today's check-ins, members, classes, money owed and follow-ups (admin.ts <c>overview</c>).</summary>
public sealed class GetOverview(ICurrentSession currentSession, IBranchDirectory branches, IOrganizationStore store, IClock clock)
{
    public async Task<OverviewResult> ExecuteAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow();
        var actor = currentSession.Require();
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var today = GymCalendar.GymDay(branch.TimeZone, clock.GetCurrentInstant());
        var c = await store.OverviewAsync(branch.Id, today, branch.TimeZone, actor.Role == Roles.Owner, actor.UserId, cancellationToken)
            .ConfigureAwait(false);
        return new OverviewResult(
            branch.Id, branch.Name, today, branch.Currency, c.CheckInsToday, c.DistinctCheckInsToday, c.ActiveMembers, c.FrozenMembers,
            c.ClassesToday, c.UnassignedClassesTodayCount, c.OutstandingMinor, c.OpenInvoicesCount, c.RenewalsDueCount, c.PlansCount,
            c.OverdueMaintenanceCount, c.FollowUpsDueTodayCount, c.TotalBranches, "As recorded in Forge; not bank-reconciled.");
    }
}
