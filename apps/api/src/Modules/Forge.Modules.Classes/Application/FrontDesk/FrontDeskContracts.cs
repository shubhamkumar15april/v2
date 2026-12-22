using NodaTime;

namespace Forge.Modules.Classes.Application.FrontDesk;

/// <summary>The 201 body of <c>POST /check-ins</c> and <c>POST /check-ins/overrides</c>.</summary>
public sealed record CheckInRecorded(
    string Id, string MemberId, string CheckedInAt, string GymDay, string Source, string AccessStatus, long OutstandingMinor, string Currency);

/// <summary>A booking as <c>POST /bookings</c> returns it (201 when created, 200 when the member already holds one).</summary>
public sealed record BookingCreated(string Id, string ClassId, string MemberId, string Status, int? WaitlistPosition);

/// <summary>The latest check-in inside the duplicate window and the member's open balance.</summary>
public sealed record CheckInTotals(Instant? Duplicate, long Amount);

/// <summary>SQL behind check-ins and booking creation (classes.ts).</summary>
public interface IFrontDeskStore
{
    Task<CheckInTotals> CheckInTotalsAsync(string branchId, string memberId, Instant now, CancellationToken cancellationToken);

    Task InsertAttendanceAsync(
        string id, string branchId, string memberId, string gymDay, Instant checkedInAt, string source, string? overrideReason, string recordedBy,
        CancellationToken cancellationToken);

    Task<string?> PoliciesAsync(string branchId, CancellationToken cancellationToken);

    Task<BookingCreated?> OpenBookingAsync(string branchId, string classId, string memberId, CancellationToken cancellationToken);

    Task<bool> CoveredAsync(string branchId, string memberId, string classDay, CancellationToken cancellationToken);

    /// <summary>Whether the member has an open suspension (<c>openSuspension()</c> in services/suspensions.ts).</summary>
    Task<bool> SuspendedAsync(string branchId, string memberId, CancellationToken cancellationToken);

    Task<(int Booked, int Sequence)> BookingCountsAsync(string classId, string branchId, CancellationToken cancellationToken);

    Task InsertBookingAsync(
        string id, string branchId, string classId, string memberId, string status, int? waitlistSeq, string createdBy, Instant createdAt,
        CancellationToken cancellationToken);
}
