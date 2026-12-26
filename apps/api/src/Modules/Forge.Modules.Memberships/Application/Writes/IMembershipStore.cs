using Forge.Application.Abstractions;
using NodaTime;

namespace Forge.Modules.Memberships.Application.Writes;

public sealed record MembershipRecord(
    string Id, string MemberId, string PlanVersionId, LocalDate StartDate, LocalDate EndDate, string Status, LocalDate? CancelEffectiveDate);

public sealed record PlanVersionRecord(string Id, int VersionNo, int DurationDays, long PriceMinor, string Currency, string PlanName, bool Active);

public sealed record NewMembership(
    string Id, string BranchId, string MemberId, string PlanVersionId, LocalDate StartDate, LocalDate EndDate, string Status, long PriceMinor,
    string Currency, string? PreviousMembershipId, string CreatedBy, Instant CreatedAt);

public sealed record MembershipSummary(string Id, string StartDate, string EndDate, string Status);

public sealed record RenewalRecord(MembershipSummary Membership, RecordedInvoice Invoice);

public sealed record FreezePolicy(bool FreezeAllowed, int MaxFreezeDays, int BranchMax);

public sealed record FreezeRecord(string Id, string Status, LocalDate StartDate, int RemainingDays, LocalDate PlannedResumeDate);

public sealed record NewFreeze(
    string Id, string BranchId, string MembershipId, LocalDate StartDate, LocalDate PlannedResumeDate, int RemainingDays, string Status,
    string Reason, string CreatedBy, Instant CreatedAt);

/// <summary>Plain statements behind memberships.ts (enroll, renew, freeze, resume, cancel).</summary>
public interface IMembershipStore
{
    Task<MembershipRecord?> FindAsync(string branchId, string membershipId, bool forUpdate, CancellationToken cancellationToken);

    /// <summary>The plan version, row-share locking its plan; null when not in the branch.</summary>
    Task<PlanVersionRecord?> PlanVersionAsync(string branchId, string planVersionId, CancellationToken cancellationToken);

    /// <summary>A non-cancelled membership overlapping the range, or one with a pending or active freeze.</summary>
    Task<bool> OverlapsAsync(string branchId, string memberId, LocalDate startDate, LocalDate endDate, CancellationToken cancellationToken);

    Task InsertAsync(NewMembership membership, CancellationToken cancellationToken);

    Task<RenewalRecord?> RenewalOfAsync(string branchId, string previousMembershipId, CancellationToken cancellationToken);

    /// <summary>A non-cancelled membership of the member starting after <paramref name="day"/>.</summary>
    Task<bool> HasLaterAsync(string branchId, string memberId, LocalDate day, CancellationToken cancellationToken);

    Task<FreezePolicy?> FreezePolicyAsync(string branchId, string planVersionId, CancellationToken cancellationToken);

    Task<IReadOnlyList<FreezeRecord>> FreezesAsync(string branchId, string membershipId, CancellationToken cancellationToken);

    Task InsertFreezeAsync(NewFreeze freeze, CancellationToken cancellationToken);

    Task SetStatusAsync(string membershipId, string status, CancellationToken cancellationToken);

    /// <summary>The membership's status, end date and auto-renew flag now.</summary>
    Task<(string Status, string EndDate, bool AutoRenew)> StandingAsync(string membershipId, CancellationToken cancellationToken);

    /// <summary>The freeze running now, or else the one planned for later; row-locked.</summary>
    Task<FreezeRecord?> OpenFreezeAsync(string branchId, string membershipId, CancellationToken cancellationToken);

    /// <summary>Calls off a planned freeze.</summary>
    Task CancelFreezeAsync(string freezeId, CancellationToken cancellationToken);

    /// <summary>Brings back a member marked inactive (WF-04) who takes a plan again.</summary>
    Task ReactivateMemberAsync(string branchId, string memberId, CancellationToken cancellationToken);

    Task ResumeAsync(string membershipId, string freezeId, LocalDate resumedOn, LocalDate newEndDate, CancellationToken cancellationToken);

    /// <summary>Cancels the member's upcoming bookings on days no live membership of theirs covers.</summary>
    Task CancelUncoveredBookingsAsync(string branchId, string memberId, CancellationToken cancellationToken);

    Task ScheduleCancelAsync(string membershipId, LocalDate effective, CancellationToken cancellationToken);
}
