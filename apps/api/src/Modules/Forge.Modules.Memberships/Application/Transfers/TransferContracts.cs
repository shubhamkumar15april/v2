using NodaTime;

namespace Forge.Modules.Memberships.Application.Transfers;

/// <summary><c>POST /members/{id}/transfer</c> (201): the member's record in the new branch.</summary>
public sealed record MemberTransferred(
    string PreviousMemberId, string MemberId, string MemberCode, string BranchId, string BranchName, IReadOnlyList<Writes.MembershipSummary> Memberships);

public sealed record TransferTarget(string Id, string Name, string TimeZone, string Currency, bool Closed);

/// <summary>What is still open at the old branch; any of it stops the transfer.</summary>
public sealed record OpenBusiness(long DueMinor, long CreditMinor, bool DeletionRequested, bool Suspended);

/// <summary>A running or upcoming membership, with the newest version of the target branch's active plan of the same name.</summary>
public sealed record LiveMembership(
    string Id, LocalDate StartDate, LocalDate EndDate, LocalDate? CancelEffectiveDate, string PlanName, string? TargetVersionId, bool Frozen);

public interface ITransferStore
{
    Task<TransferTarget?> TargetAsync(string branchId, CancellationToken cancellationToken);

    Task<OpenBusiness> OpenBusinessAsync(string branchId, string memberId, CancellationToken cancellationToken);

    /// <summary>The member's active, scheduled and frozen memberships, oldest first; row-locked.</summary>
    Task<IReadOnlyList<LiveMembership>> LiveMembershipsAsync(string branchId, string memberId, string targetBranchId, CancellationToken cancellationToken);
}
