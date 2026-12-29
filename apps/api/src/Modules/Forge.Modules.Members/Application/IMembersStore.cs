using System.Text.Json.Serialization;
using Forge.Application.Abstractions;
using NodaTime;

namespace Forge.Modules.Members.Application;

/// <summary>A member's messaging opt-ins; a member who was never asked is opted out of every channel.</summary>
public sealed record MessagingConsent(bool SmsOptIn, bool WhatsappOptIn, bool EmailOptIn, string UpdatedSource, string? UpdatedAt)
{
    public static readonly MessagingConsent NeverAsked = new(false, false, false, "default_opt_out", null);
}

/// <summary>A new member row.</summary>
public sealed record NewMember(
    string Id, string BranchId, string MemberCode, string FirstName, string LastName, string? Phone, string? Email, string? Notes,
    bool AllowDuplicatePhone, string? DuplicatePhoneReason, string? LegacyReference, Instant CreatedAt);

/// <summary>Editable member fields (PATCH /members/{id}).</summary>
public sealed record MemberChanges(
    string FirstName, string LastName, string? Phone, string? Email, string? Notes, bool AllowDuplicatePhone, string? DuplicatePhoneReason);

/// <summary>Filters of GET /members, already validated.</summary>
public sealed record MemberListQuery(
    string BranchId, string? Pattern, LocalDate Today, string? AccessStatus, string? After, Instant HighWater,
    string? OwnTrainerId, string? TrainerId, bool RenewalDue, int Take);

public sealed record MemberListRow(
    string Id, string MemberCode, string FirstName, string LastName, string? Phone, string AccessStatus, int Version,
    string? MembershipEndsOn, string? TrainerName, long? OutstandingMinor);

/// <summary>A member with a current membership who has not checked in lately.</summary>
public sealed record InactiveMemberRow(string MemberId, string MemberCode, string MemberName, string? Phone, string MembershipEndDate, Instant? LastCheckInAt);

/// <summary>Keyset of the list: members who never checked in first, then the longest away, then id.</summary>
public sealed record InactiveMemberCursor(string? LastCheckInAt, string Id);

public sealed record MemberFinancials(long OutstandingMinor, long UnallocatedMinor);

public sealed record AttendanceRow(string Id, Instant CheckedInAt, string GymDay, string Source);

public sealed record TrainerHistoryRow(string Id, string TrainerId, string? TrainerName, string AssignedFrom, string? AssignedTo);

public sealed record UpcomingBookingRow(string Id, string ClassId, string ClassName, Instant StartsAt, string Status, int? WaitlistSeq);

/// <summary>A membership of the member; the price is left out for trainers, who see no money.</summary>
public sealed record MembershipRow(
    string Id, string Status, string StartDate, string EndDate, string PlanName, int VersionNo,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] long? PriceMinor, string Currency, string? CancelEffectiveDate,
    bool AutoRenew, OpenFreeze? Freeze);

/// <summary>A membership's freeze: running (<c>active</c>) or planned for later (<c>scheduled</c>).</summary>
public sealed record OpenFreeze(string Status, string StartDate, string PlannedResumeDate);

public sealed record MembershipEventRow(string Id, string MembershipId, string Type, string OccurredOn, string PayloadJson);

public sealed record InvoiceExportRow(string Id, string Number, string Status, long TotalMinor, string Currency, string IssueDate);

public sealed record AttendanceExportRow(string Id, string GymDay, string Source);

public sealed record DeletionRequestRow(string Id, string MemberId, string Status, string? Reason, Instant CreatedAt);

/// <summary>Keyset of the deletion requests: newest first, then id.</summary>
public sealed record DeletionRequestCursor(string CreatedAt, string Id);

/// <summary>The counts behind GET /members/{id}/delete-check.</summary>
public sealed record DeleteCounts(
    bool HasLegalHold, int ActiveMembershipCount, int MembershipCount, int NonVoidInvoiceCount, int InvoiceCount, long OutstandingMinor,
    int PaymentCount, int RefundCount, int AttendanceCount, int BiometricMappingCount, bool HasLinkedPortalAccount, bool OwnerMfaEnabled);

/// <summary>Member persistence (members.ts SQL; reads are plain SELECTs, shaping happens in the use cases).</summary>
public interface IMembersStore
{
    Task<MemberRecord?> FindAsync(string branchId, string memberId, string? ownTrainerId, bool forUpdate, CancellationToken cancellationToken);

    /// <summary><c>pg_advisory_xact_lock(hashtext('phone:{branch}:{phone}'))</c>.</summary>
    Task LockPhoneAsync(string branchId, string phone, CancellationToken cancellationToken);

    /// <summary>The member code already using <paramref name="phone"/>, if any.</summary>
    Task<string?> PhoneOwnerAsync(string branchId, string phone, string? exceptMemberId, CancellationToken cancellationToken);

    Task<int> NextMemberNumberAsync(string branchId, CancellationToken cancellationToken);

    Task InsertAsync(NewMember member, CancellationToken cancellationToken);

    Task UpdateAsync(string memberId, MemberChanges changes, CancellationToken cancellationToken);

    Task SetStatusAsync(string memberId, string status, CancellationToken cancellationToken);

    /// <summary>Whether the member has an active, frozen or scheduled membership.</summary>
    Task<bool> HasLiveMembershipAsync(string branchId, string memberId, CancellationToken cancellationToken);

    /// <summary>Brings back the record of someone who left this branch before (same phone and name), or null.</summary>
    Task<MovedMember?> ReturningRecordAsync(string branchId, MemberRecord member, CancellationToken cancellationToken);

    /// <summary>Marks the member as left, releases their trainer and moves their portal login to the new record, signed out.</summary>
    Task<string?> LeaveBranchAsync(MemberRecord member, string newMemberId, string targetBranchId, LocalDate today, CancellationToken cancellationToken);

    Task<IReadOnlyList<MemberListRow>> ListAsync(MemberListQuery query, CancellationToken cancellationToken);

    /// <summary>Members with an active or frozen membership and no check-in in the last <paramref name="days"/> days (500 at most).</summary>
    Task<IReadOnlyList<InactiveMemberRow>> InactiveAsync(
        string branchId, LocalDate today, int days, string timeZone, InactiveMemberCursor? after, int take, CancellationToken cancellationToken);

    Task<MemberFinancials> FinancialsAsync(string branchId, string memberId, CancellationToken cancellationToken);

    Task<IReadOnlyList<AttendanceRow>> RecentAttendanceAsync(string branchId, string memberId, CancellationToken cancellationToken);

    Task<IReadOnlyList<TrainerHistoryRow>> TrainerHistoryAsync(string branchId, string memberId, CancellationToken cancellationToken);

    Task<IReadOnlyList<UpcomingBookingRow>> UpcomingBookingsAsync(string branchId, string memberId, Instant now, CancellationToken cancellationToken);

    Task<IReadOnlyList<MembershipRow>> MembershipsAsync(string branchId, string memberId, CancellationToken cancellationToken);

    Task<IReadOnlyList<MembershipEventRow>> EventsAsync(string branchId, string memberId, CancellationToken cancellationToken);

    Task<IReadOnlyList<InvoiceExportRow>> InvoicesAsync(string branchId, string memberId, CancellationToken cancellationToken);

    Task<IReadOnlyList<AttendanceExportRow>> AttendanceAsync(string branchId, string memberId, CancellationToken cancellationToken);

    Task<IReadOnlyList<DeletionRequestRow>> DeletionRequestsAsync(string branchId, DeletionRequestCursor? after, int take, CancellationToken cancellationToken);

    /// <summary>The trainer's status, row-share locked; null when not in the branch.</summary>
    Task<string?> TrainerStatusAsync(string branchId, string trainerId, CancellationToken cancellationToken);

    Task AssignTrainerAsync(string branchId, string memberId, string trainerId, string assignmentId, LocalDate today, string actorUserId, Instant now, CancellationToken cancellationToken);

    /// <summary>The member's messaging opt-ins, or null when they were never asked.</summary>
    Task<MessagingConsent?> MessagingConsentAsync(string branchId, string memberId, CancellationToken cancellationToken);

    Task<bool> HasPendingErasureAsync(string memberId, CancellationToken cancellationToken);

    Task<bool> HasActiveLegalHoldAsync(string branchId, string memberId, CancellationToken cancellationToken);

    /// <summary>Scrubs the member, converted leads, linked portal accounts and exports; queues identity erasure; records the tombstone.</summary>
    Task AnonymizeAsync(string branchId, string memberId, string actorUserId, Instant now, CancellationToken cancellationToken);

    Task<DeleteCounts> DeleteCountsAsync(string branchId, string memberId, string actorUserId, CancellationToken cancellationToken);

    Task<IReadOnlyList<BiometricDeviceUser>> BiometricUsersAsync(string branchId, string memberId, CancellationToken cancellationToken);

    /// <summary>Removes every non-ledger record of the member, its portal accounts and the member itself (after the tombstone).</summary>
    Task DeleteAsync(string branchId, string memberId, string actorUserId, Instant now, CancellationToken cancellationToken);

    /// <summary>Removes the member row itself, after the audit event is written.</summary>
    Task RemoveMemberAsync(string branchId, string memberId, CancellationToken cancellationToken);

    Task<IReadOnlyList<string>> ErasureTasksAsync(string memberId, CancellationToken cancellationToken);

    Task CompleteErasureTaskAsync(string authUserId, string memberId, CancellationToken cancellationToken);

    /// <summary>Queued identity removals across all branches, oldest first (the background retry job's work list).</summary>
    Task<IReadOnlyList<PendingErasure>> PendingErasureTasksAsync(int limit, CancellationToken cancellationToken);
}

/// <summary>One <c>auth_erasure_tasks</c> row: a portal identity still to remove for an anonymized or deleted member.</summary>
public sealed record PendingErasure(string AuthUserId, string MemberId);
