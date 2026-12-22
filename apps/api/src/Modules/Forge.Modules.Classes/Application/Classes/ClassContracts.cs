using NodaTime;

namespace Forge.Modules.Classes.Application.Classes;

/// <summary>A class row (<c>gymClass()</c>); times stay instants until they are written to JSON.</summary>
public sealed record ClassRecord(
    string Id, string Name, string? TrainerId, Instant StartsAt, Instant EndsAt, int Capacity, string Status, int Version,
    string DeliveryMode, string? MeetingUrl, string? Location);

/// <summary>A class as the API returns it (<c>GET /classes/{id}</c>, create, update).</summary>
public sealed record ClassItem(
    string Id, string Name, string? TrainerId, string StartsAt, string EndsAt, int Capacity, string Status, int Version,
    string DeliveryMode, string? MeetingUrl, string? Location);

public sealed record ClassListItem(
    string Id, string Name, string? TrainerId, string StartsAt, string EndsAt, int Capacity, string Status, int Version,
    string DeliveryMode, string? MeetingUrl, string? Location, int BookedCount, int WaitlistCount);

public sealed record ClassPage(IReadOnlyList<ClassListItem> Items, string? NextCursor);

public sealed record ClassCursor(string StartsAt, string Id);

public sealed record ClassCancelled(string Id, string Status, IReadOnlyList<string> AffectedMemberIds);

public sealed record BookingItem(
    string Id, string BranchId, string ClassId, string MemberId, string Status, int? WaitlistSeq, string? SkipReason, bool LateCancel,
    string CreatedBy, string CreatedAt, string? CancelledAt, string? MemberCode, string? MemberName);

public sealed record BookingList(IReadOnlyList<BookingItem> Items);

public sealed record BookingCancelled(string Id, string Status, bool LateCancel, string? PromotedBookingId);

/// <summary>A waitlisted booking considered for promotion, in queue order.</summary>
public sealed record WaitlistCandidate(string Id, bool Anonymized, bool Eligible);

public sealed record ClassFilter(
    string BranchId, bool TrainerOnly, string? TrainerId, string? TrainerFilter, string? FromDay, string? ToDay, bool MemberView, string? MemberId,
    string TimeZone);
