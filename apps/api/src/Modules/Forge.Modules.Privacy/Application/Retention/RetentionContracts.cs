using NodaTime;

namespace Forge.Modules.Privacy.Application.Retention;

public sealed record RetentionDueItem(string MemberId, string MemberCode, string DisplayName, string? LastMembershipEndDate, int AssessmentCount, bool HasLegalHold);

public sealed record RetentionDuePage(IReadOnlyList<RetentionDueItem> Items);

public sealed record LegalHoldCreated(string Id, string MemberId, bool Active);

public sealed record RetentionWipe(int WipedAssessmentCount);

/// <summary>SQL for privacy.ts: retention list, legal holds, assessment wipes and tombstones.</summary>
public interface IPrivacyStore
{
    Task<IReadOnlyList<RetentionDueItem>> ListDueAsync(string branchId, LocalDate lastEndCutoff, CancellationToken cancellationToken);

    Task<bool> LockMemberAsync(string branchId, string memberId, CancellationToken cancellationToken);

    Task LockMembersAsync(string branchId, IReadOnlyList<string> memberIds, CancellationToken cancellationToken);

    Task InsertLegalHoldAsync(string id, string branchId, string memberId, string reason, string userId, Instant now, CancellationToken cancellationToken);

    /// <summary>Wipes the live assessments of <paramref name="memberIds"/>; returns the wiped count per member (member id order).</summary>
    Task<IReadOnlyList<(string MemberId, int Count)>> WipeAssessmentsAsync(string branchId, IReadOnlyList<string> memberIds, CancellationToken cancellationToken);

    Task InsertTombstoneAsync(string id, string branchId, string memberId, string userId, Instant now, CancellationToken cancellationToken);
}
