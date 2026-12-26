using NodaTime;

namespace Forge.Modules.Portal.Application;

// Workout plans (trainer-authored, versioned; members see published versions only).
public sealed record WorkoutVersionItem(string Id, int VersionNo, string ContentJson, bool Published, string? PublishedAt, string CreatedAt);

public sealed record WorkoutPlanItem(string Id, string Title, string TrainerId, IReadOnlyList<WorkoutVersionItem> Versions);

public sealed record WorkoutPlans(IReadOnlyList<WorkoutPlanItem> Items, string Disclaimer);

public sealed record WorkoutPlanCreated(string Id, string Title, string DraftVersionId, int VersionNo);

public sealed record WorkoutVersionCreated(string Id, int VersionNo, bool Published);

public sealed record WorkoutVersionPublished(string Id, int VersionNo, bool Published, string PublishedAt);

// Health consent and assessments.
public sealed record ConsentItem(string Id, string Purpose, string EvidenceNote, string GrantedAt, string? WithdrawnAt);

public sealed record ConsentGranted(string Id, string MemberId, string Purpose, string GrantedAt);

public sealed record ConsentWithdrawn(string Id, string WithdrawnAt);

public sealed record AssessmentItem(string Id, string AssessedOn, string AssessorUserId, string MeasuresJson, string? Notes, string? ConsentId);

/// <summary><c>GET /members/{id}/assessments</c>: the assessments and the consent records that allow them.</summary>
public sealed record Assessments(bool HasActiveConsent, string Disclaimer, IReadOnlyList<AssessmentItem> Items, IReadOnlyList<ConsentItem> Consents);

public sealed record AssessmentCreated(string Id, string AssessedOn, string Disclaimer);

// Member and trainer portals. TimeZone is the branch's IANA zone, so the portal shows class times in branch time.
public sealed record PortalMember(
    string Id, string MemberCode, string FirstName, string LastName, string? Phone, string? Email, string AccessStatus, string Currency);

public sealed record PortalMembership(
    string Id, string Status, string StartDate, string EndDate, string PlanName, int VersionNo, long PriceMinor, string Currency, string? CancelEffectiveDate,
    bool AutoRenew, PortalFreeze? Freeze);

/// <summary>A membership's freeze: running (<c>active</c>) or planned for later (<c>scheduled</c>).</summary>
public sealed record PortalFreeze(string Status, string StartDate, string PlannedResumeDate);

public sealed record PortalInvoice(string Id, string Number, string Status, long TotalMinor, string Currency, long OutstandingMinor);

public sealed record PortalAttendance(string Id, string GymDay, string Source);

public sealed record PortalBooking(
    string Id, string ClassId, string ClassName, string StartsAt, string Status, string DeliveryMode, string? MeetingUrl, string? Location);

public sealed record PortalAnnouncement(string Id, string Title, string Body);

public sealed record MemberPortal(
    PortalMember Member,
    IReadOnlyList<PortalMembership> Memberships,
    IReadOnlyList<PortalInvoice> Invoices,
    IReadOnlyList<PortalAttendance> RecentAttendance,
    IReadOnlyList<PortalBooking> UpcomingBookings,
    IReadOnlyList<PortalAnnouncement> Announcements,
    string TimeZone);

public sealed record DeletionRequested(string Id, string Status);

public sealed record AssignedMember(string Id, string MemberCode, string DisplayName);

public sealed record TrainerClass(
    string Id, string Name, string StartsAt, string EndsAt, int Capacity, string DeliveryMode, string? MeetingUrl, string? Location, string Status);

public sealed record TrainerTask(string Id, string Description, string DueOn, string Status, int Version);

public sealed record TrainerAnnouncement(string Id, string Title, string Body, string Audience);

public sealed record TrainerPortal(
    string TrainerId,
    IReadOnlyList<AssignedMember> AssignedMembers,
    IReadOnlyList<TrainerClass> UpcomingClasses,
    IReadOnlyList<TrainerTask> MaintenanceTasks,
    IReadOnlyList<TrainerAnnouncement> Announcements,
    string TimeZone);

// Store rows.
public sealed record PlanRow(string Id, string MemberId, string Title);

public sealed record PlanListRow(string Id, string Title, string TrainerId);

public sealed record VersionRow(string Id, string PlanId, int VersionNo, string ContentJson, Instant? PublishedAt, Instant CreatedAt);

public sealed record ConsentRow(string Id, string Purpose, string EvidenceNote, Instant GrantedAt, Instant? WithdrawnAt);

public sealed record AssessmentRow(string Id, string AssessedOn, string AssessorUserId, string MeasuresJson, string? Notes, string? ConsentId);

public sealed record BookingRow(
    string Id, string ClassId, string ClassName, Instant StartsAt, string Status, string DeliveryMode, string? MeetingUrl, string? Location);

public sealed record TrainerClassRow(
    string Id, string Name, Instant StartsAt, Instant EndsAt, int Capacity, string DeliveryMode, string? MeetingUrl, string? Location, string Status);

/// <summary>SQL from portal.ts. Aggregates the BFF built with <c>jsonb_agg</c> are read as rows and shaped in C#.</summary>
public interface IPortalStore
{
    Task<PlanRow?> LockPlanAsync(string id, string branchId, CancellationToken cancellationToken);

    Task InsertPlanAsync(string id, string branchId, string memberId, string trainerId, string title, Instant createdAt, CancellationToken cancellationToken);

    Task<int> LastVersionAsync(string planId, CancellationToken cancellationToken);

    Task InsertVersionAsync(string id, string planId, int versionNo, string content, string createdBy, Instant createdAt, CancellationToken cancellationToken);

    Task<VersionRow?> LockVersionAsync(string versionId, string planId, CancellationToken cancellationToken);

    Task PublishAsync(string versionId, Instant publishedAt, CancellationToken cancellationToken);

    Task<IReadOnlyList<PlanListRow>> PlansAsync(string branchId, string memberId, CancellationToken cancellationToken);

    Task<IReadOnlyList<VersionRow>> VersionsAsync(IReadOnlyList<string> planIds, bool publishedOnly, CancellationToken cancellationToken);

    Task InsertConsentAsync(
        string id, string branchId, string memberId, string purpose, Instant grantedAt, string evidenceNote, string recordedBy, CancellationToken cancellationToken);

    Task<(string Id, string MemberId)?> ConsentAsync(string id, string branchId, CancellationToken cancellationToken);

    Task<Instant> WithdrawConsentAsync(string id, string branchId, CancellationToken cancellationToken);

    Task<IReadOnlyList<ConsentRow>> ConsentsAsync(string branchId, string memberId, CancellationToken cancellationToken);

    Task<bool> HasActiveAssessmentConsentAsync(string branchId, string memberId, CancellationToken cancellationToken);

    Task<string?> LockActiveAssessmentConsentAsync(string branchId, string memberId, CancellationToken cancellationToken);

    Task<string> NormalizeJsonAsync(string json, CancellationToken cancellationToken);

    Task InsertAssessmentAsync(
        string id, string branchId, string memberId, string assessedOn, string assessorUserId, string measures, string consentId, Instant createdAt,
        CancellationToken cancellationToken);

    Task<IReadOnlyList<AssessmentRow>> AssessmentsAsync(string branchId, string memberId, CancellationToken cancellationToken);

    Task<IReadOnlyList<PortalMembership>> MembershipsAsync(string branchId, string memberId, CancellationToken cancellationToken);

    Task<IReadOnlyList<PortalInvoice>> InvoicesAsync(string branchId, string memberId, CancellationToken cancellationToken);

    Task<IReadOnlyList<PortalAttendance>> RecentAttendanceAsync(string branchId, string memberId, CancellationToken cancellationToken);

    Task<IReadOnlyList<BookingRow>> UpcomingBookingsAsync(string branchId, string memberId, CancellationToken cancellationToken);

    Task<IReadOnlyList<PortalAnnouncement>> MemberAnnouncementsAsync(string branchId, CancellationToken cancellationToken);

    /// <summary>The oldest pending deletion request of the member, if any.</summary>
    Task<string?> PendingDeletionRequestAsync(string branchId, string memberId, CancellationToken cancellationToken);

    Task InsertDeletionRequestAsync(string id, string branchId, string memberId, string requestedBy, string reason, Instant createdAt, CancellationToken cancellationToken);

    Task<IReadOnlyList<AssignedMember>> AssignedMembersAsync(string branchId, string trainerId, CancellationToken cancellationToken);

    Task<IReadOnlyList<TrainerClassRow>> UpcomingClassesAsync(string branchId, string trainerId, CancellationToken cancellationToken);

    Task<IReadOnlyList<TrainerTask>> MaintenanceTasksAsync(string branchId, string userId, CancellationToken cancellationToken);

    Task<IReadOnlyList<TrainerAnnouncement>> TrainerAnnouncementsAsync(string branchId, CancellationToken cancellationToken);
}

/// <summary><c>GET /portal</c>: a trainer gets the trainer half, a member the member half; the other is null.</summary>
public sealed record PortalHome(MemberPortal? Member, TrainerPortal? Trainer);
