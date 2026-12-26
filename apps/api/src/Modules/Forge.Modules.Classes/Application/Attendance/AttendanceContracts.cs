using NodaTime;

namespace Forge.Modules.Classes.Application.Attendance;

public sealed record AttendanceItem(
    string Id, string MemberId, string? MemberCode, string? MemberName, string CheckedInAt, string GymDay, string Source, string? OverrideReason);

/// <summary><c>GET /attendance</c>; <paramref name="Occupancy"/> comes with the first page only.</summary>
public sealed record AttendancePage(IReadOnlyList<AttendanceItem> Items, string? NextCursor, Occupancy? Occupancy);

public sealed record AttendanceCursor(string CheckedInAt, string Id);

public sealed record AttendanceFilter(string BranchId, string? FromDay, string? ToDay, string? Source, string? MemberId, string? Pattern);

/// <summary>The check-in a check-out closes.</summary>
public sealed record CheckInRow(string Id, string MemberId, Instant CheckedInAt);

/// <summary><c>POST /check-ins/{id}/check-out</c>.</summary>
public sealed record CheckedOut(string AttendanceId, string MemberId, string CheckedInAt, string CheckedOutAt);

/// <summary>A member who checked in today and has not checked out.</summary>
public sealed record Occupant(string AttendanceId, string MemberId, string MemberCode, string MemberName, string CheckedInAt);

/// <summary>Today's check-ins and who is still inside (WF-26): the counts are complete, <paramref name="Present"/> holds the newest 200.</summary>
public sealed record Occupancy(string GymDay, int CheckedIn, int Inside, IReadOnlyList<Occupant> Present);

public interface IAttendanceStore
{
    Task<List<AttendanceItem>> ListAsync(AttendanceFilter filter, AttendanceCursor? after, int take, CancellationToken cancellationToken);

    Task<CheckInRow?> CheckInAsync(string branchId, string attendanceId, CancellationToken cancellationToken);

    /// <summary>Appends the check-out; false when the check-in already has one.</summary>
    Task<bool> RecordCheckOutAsync(string branchId, string attendanceId, Instant checkedOutAt, string recordedBy, CancellationToken cancellationToken);

    Task<(int CheckedIn, int Inside)> OccupancyCountsAsync(string branchId, string gymDay, CancellationToken cancellationToken);

    Task<IReadOnlyList<Occupant>> PresentAsync(string branchId, string gymDay, CancellationToken cancellationToken);
}
