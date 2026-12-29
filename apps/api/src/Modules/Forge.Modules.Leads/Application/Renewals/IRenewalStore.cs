using NodaTime;

namespace Forge.Modules.Leads.Application.Renewals;

public interface IRenewalStore
{
    /// <summary>The plans due for renewal within <paramref name="days"/> of today, or within the branch's own window when null.</summary>
    Task<List<RenewalItem>> ListAsync(
        string branchId, string today, int? days, string? pattern, RenewalCursor? after, int take, CancellationToken cancellationToken);

    /// <summary>Locks the membership; false when it is not in the branch.</summary>
    Task<bool> LockMembershipAsync(string membershipId, string branchId, CancellationToken cancellationToken);

    /// <summary>Closes every open follow-up of the membership (<c>closed_at=now()</c>).</summary>
    Task CloseOpenAsync(string branchId, string membershipId, CancellationToken cancellationToken);

    Task InsertAsync(NewFollowUp followUp, CancellationToken cancellationToken);

    Task<FollowUpClosed?> LockFollowUpAsync(string followUpId, string membershipId, string branchId, CancellationToken cancellationToken);

    Task CloseAsync(string followUpId, Instant closedAt, CancellationToken cancellationToken);
}

public sealed record NewFollowUp(
    FollowUpCreated FollowUp, string BranchId, string? FollowUpOn, Instant? ClosedAt, string CreatedBy, Instant CreatedAt);
