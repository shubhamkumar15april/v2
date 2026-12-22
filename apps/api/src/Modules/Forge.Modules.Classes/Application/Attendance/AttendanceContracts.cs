namespace Forge.Modules.Classes.Application.Attendance;

public sealed record AttendanceItem(
    string Id, string MemberId, string? MemberCode, string? MemberName, string CheckedInAt, string GymDay, string Source, string? OverrideReason);

public sealed record AttendancePage(IReadOnlyList<AttendanceItem> Items, string? NextCursor);

public sealed record AttendanceCursor(string CheckedInAt, string Id);

public sealed record AttendanceFilter(string BranchId, string? FromDay, string? ToDay, string? Source, string? MemberId, string? Pattern);

public interface IAttendanceStore
{
    Task<List<AttendanceItem>> ListAsync(AttendanceFilter filter, AttendanceCursor? after, int take, CancellationToken cancellationToken);
}
