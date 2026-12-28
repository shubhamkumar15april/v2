using NodaTime;

namespace Forge.Modules.Classes.Application.FrontDesk;

/// <summary>The 201 body of <c>POST /check-ins</c>.</summary>
public sealed record CheckInRecorded(
    string Id, string MemberId, string CheckedInAt, string GymDay, string Source, string AccessStatus, long OutstandingMinor, string Currency);

/// <summary>A booking as <c>POST /bookings</c> returns it (201 when created, 200 when the member already holds one).</summary>
public sealed record BookingCreated(string Id, string ClassId, string MemberId, string Status, int? WaitlistPosition);

/// <summary>A check-in to save. <c>Allowed</c> is false when the member has no access today and nobody overrode that.</summary>
public sealed record NewCheckIn(
    string Id, string BranchId, string MemberId, string GymDay, Instant CheckedInAt, string Source, string? OverrideReason, string RecordedBy, bool Allowed);

/// <summary>What the check-in met: an open suspension, the latest check-in inside the duplicate window, and the member's open balance.</summary>
public sealed record CheckInOutcome(bool Suspended, Instant? Duplicate, long Amount);

/// <summary>Everything the booking rules need: the branch policies, a booking the member already holds, cover on the class day and the class's counts.</summary>
public sealed record BookingFacts(string? Policies, BookingCreated? Existing, bool Covered, int Booked, int Sequence);

/// <summary>SQL behind check-ins and booking creation (classes.ts).</summary>
public interface IFrontDeskStore
{
    /// <summary>One statement: saves the check-in only when nothing stands in its way, and returns what did.</summary>
    Task<CheckInOutcome> SaveCheckInAsync(NewCheckIn checkIn, CancellationToken cancellationToken);

    /// <summary>One statement; call it once the class is locked.</summary>
    Task<BookingFacts> BookingFactsAsync(string branchId, string classId, string memberId, string classDay, CancellationToken cancellationToken);

    /// <summary>Whether the member has an open suspension (<c>openSuspension()</c> in services/suspensions.ts).</summary>
    Task<bool> SuspendedAsync(string branchId, string memberId, CancellationToken cancellationToken);

    Task InsertBookingAsync(
        string id, string branchId, string classId, string memberId, string status, int? waitlistSeq, string createdBy, Instant createdAt,
        CancellationToken cancellationToken);
}
