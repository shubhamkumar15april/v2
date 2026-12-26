using NodaTime;

namespace Forge.Modules.Classes.Application.Classes;

public interface IClassStore
{
    /// <summary>The class in the branch, or null; <paramref name="forUpdate"/> takes a row lock.</summary>
    Task<ClassRecord?> GetAsync(string id, string branchId, bool forUpdate, CancellationToken cancellationToken);

    Task<List<ClassListItem>> ListAsync(ClassFilter filter, ClassCursor? after, int take, CancellationToken cancellationToken);

    Task<bool> TrainerExistsAsync(string trainerId, string branchId, CancellationToken cancellationToken);

    /// <summary>Whether more than <paramref name="capacity"/> bookings hold a seat.</summary>
    Task<bool> BookedAboveAsync(string classId, int capacity, CancellationToken cancellationToken);

    Task<int> BookedCountAsync(string classId, CancellationToken cancellationToken);

    Task<bool> MemberBookedAsync(string branchId, string classId, string memberId, CancellationToken cancellationToken);

    Task InsertAsync(ClassRecord record, string branchId, string createdBy, Instant createdAt, CancellationToken cancellationToken);

    Task UpdateAsync(ClassRecord record, CancellationToken cancellationToken);

    /// <summary>Sets who came (booking id to status) on bookings that hold a seat in the class; returns how many matched.</summary>
    Task<int> MarkAttendanceAsync(string classId, string branchId, IReadOnlyDictionary<string, string> marks, CancellationToken cancellationToken);

    /// <summary>Marks the class cancelled and cancels its open bookings; returns the affected member ids (one per booking).</summary>
    Task<IReadOnlyList<string>> CancelAsync(string classId, string branchId, CancellationToken cancellationToken);

    Task<IReadOnlyList<BookingItem>> BookingsAsync(string branchId, string classId, bool memberView, string? memberId, CancellationToken cancellationToken);

    Task<string?> BookingClassIdAsync(string bookingId, string branchId, CancellationToken cancellationToken);

    Task<(string Id, string Status)?> LockBookingAsync(string bookingId, string branchId, CancellationToken cancellationToken);

    Task CancelBookingAsync(string bookingId, bool lateCancel, CancellationToken cancellationToken);

    Task<IReadOnlyList<WaitlistCandidate>> WaitlistAsync(string branchId, string classId, string classDay, string today, CancellationToken cancellationToken);

    Task PromoteAsync(string bookingId, CancellationToken cancellationToken);

    Task SkipAsync(string bookingId, string reason, CancellationToken cancellationToken);
}
