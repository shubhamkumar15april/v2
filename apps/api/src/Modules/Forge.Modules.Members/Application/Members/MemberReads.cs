using System.Text.Json;
using System.Text.Json.Serialization;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Members.Application.Suspensions;
using Forge.SharedKernel.Access;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Problems;
using NodaTime;
using NodaTime.Text;

namespace Forge.Modules.Members.Application.Members;

/// <summary>One row of GET /members. Phone and balance are null for trainers.</summary>
public sealed record MemberListItem(
    string Id, string MemberCode, string DisplayName, string? Phone, string AccessStatus, int Version,
    string? MembershipEndsOn, string? TrainerName, long? OutstandingMinor);

public sealed record MemberList(IReadOnlyList<MemberListItem> Items, string? NextCursor);

public sealed record AttendanceItem(string Id, string CheckedInAt, string GymDay, string Source);

public sealed record UpcomingBookingItem(string Id, string ClassId, string ClassName, string StartsAt, string Status, int? WaitlistSeq);

/// <summary>GET /members/{id}. Trainers do not receive the two balances; phone, email and notes are null for them.</summary>
public sealed record MemberDetail(
    string Id,
    string MemberCode,
    string FirstName,
    string LastName,
    string? Phone,
    string? Email,
    string? Notes,
    PersonDetails? Details,
    string Status,
    int Version,
    bool AllowDuplicatePhone,
    string? DuplicatePhoneReason,
    string CreatedAt,
    string AccessStatus,
    IReadOnlyList<AttendanceItem> RecentAttendance,
    IReadOnlyList<TrainerHistoryRow> TrainerHistory,
    IReadOnlyList<UpcomingBookingItem> UpcomingBookings,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] long? OutstandingMinor,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] long? UnallocatedMinor,
    IReadOnlyList<MemberSuspensionItem>? Suspensions,
    MessagingConsent MessagingConsent,
    string Currency,
    IReadOnlyList<MembershipRow> Memberships);

public sealed record MemberHistory(IReadOnlyList<MembershipRow> Memberships, IReadOnlyList<MembershipEventRow> Events);

public sealed record DeletionRequestItem(string Id, string MemberId, string Status, string? Reason, string CreatedAt);

public sealed record DeletionRequestList(IReadOnlyList<DeletionRequestItem> Items, string? NextCursor);

/// <summary>GET /members: keyset pages by id under a creation-time high-water mark, with the members.ts filters.</summary>
public sealed class ListMembers(
    ICurrentSession currentSession,
    IMembersStore store,
    IKeysetCursorCodec cursors,
    IClock clock)
{
    /// <summary><c>not_active</c> is every member without a running or upcoming plan: expired, frozen, none and inactive.</summary>
    private static readonly string[] Statuses = ["active", "frozen", "scheduled", "expired", "none", "inactive", "not_active"];

    public async Task<MemberList> ExecuteAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("q", "status", "trainerId", "renewalDue", "cursor", "limit");
        var actor = currentSession.Require();
        var pattern = cursors.IlikePattern(query.Get("q"));
        var rawStatus = Blank(query.Get("status"));
        var status = rawStatus is null ? null : Input.Choice(JsonSerializer.SerializeToElement(rawStatus.ToLowerInvariant()), "status", Statuses);
        var trainerId = Blank(query.Get("trainerId"));
        if (trainerId is { Length: > 64 })
        {
            throw Problem.Invalid("trainerId is too long.");
        }

        var renewal = string.Equals(query.Get("renewalDue"), "true", StringComparison.OrdinalIgnoreCase);
        var pageSize = Input.Limit(query.Get("limit"));
        var isTrainer = !actor.Can(Permissions.MembersReadAll);
        var filter = cursors.FilterKey(pattern, status, trainerId, renewal, actor.Role, actor.TrainerId);
        var (after, highWater) = Decode(query.Get("cursor"), filter, actor.BranchId);
        var today = GymCalendar.ParseDate(GymCalendar.GymDay(actor.BranchTimeZone, clock.GetCurrentInstant()));
        var rows = (await store.ListAsync(
            new MemberListQuery(actor.BranchId, pattern, today, status, after, highWater, isTrainer ? actor.TrainerId ?? string.Empty : null, trainerId, renewal, pageSize + 1),
            cancellationToken).ConfigureAwait(false)).ToList();
        var more = rows.Count > pageSize;
        if (more)
        {
            rows.RemoveAt(rows.Count - 1);
        }

        string? next = null;
        if (more && rows.Count > 0)
        {
            next = cursors.SealRaw(
            [
                new("branch", actor.BranchId),
                new("filter", filter),
                new("after", rows[^1].Id),
                new("highWater", JsTimestamp.Format(highWater)),
            ]);
        }

        return new MemberList(
            rows.Select(r => new MemberListItem(
                r.Id, r.MemberCode, $"{r.FirstName} {r.LastName}", r.Phone, r.AccessStatus, r.Version,
                r.MembershipEndsOn, r.TrainerName, r.OutstandingMinor)).ToList(),
            next);
    }

    private (string? After, Instant HighWater) Decode(string? raw, string filter, string branchId)
    {
        if (string.IsNullOrEmpty(raw))
        {
            return (null, clock.GetCurrentInstant());
        }

        try
        {
            using var document = JsonDocument.Parse(cursors.OpenRaw(raw));
            var data = document.RootElement;
            if (data.ValueKind == JsonValueKind.Object
                && data.TryGetProperty("branch", out var b) && b.ValueKind == JsonValueKind.String && b.GetString() == branchId
                && data.TryGetProperty("filter", out var f) && f.ValueKind == JsonValueKind.String && f.GetString() == filter
                && data.TryGetProperty("after", out var a) && a.ValueKind == JsonValueKind.String
                && data.TryGetProperty("highWater", out var h) && h.ValueKind == JsonValueKind.String)
            {
                return (a.GetString(), JsTimestamp.Parse(h.GetString()!));
            }
        }
        catch (Exception ex) when (ex is JsonException or FormatException or ArgumentException or UnparsableValueException)
        {
            // Falls through to the 400 below.
        }

        throw new ForgeProblemException(400, ProblemCodes.ValidationError, "Malformed or filter-mismatched pagination cursor.");
    }

    private static string? Blank(string? value)
    {
        var trimmed = value is null ? null : Input.JsTrim(value);
        return string.IsNullOrEmpty(trimmed) ? null : trimmed;
    }
}

/// <summary>GET /members/{id}, /members/{id}/history and /members/deletion-requests.</summary>
public sealed class MemberQueries(
    ICurrentSession currentSession,
    IBranchDirectory branches,
    IMemberRecords members,
    IKeysetCursorCodec cursors,
    IMembersStore store,
    IMemberSuspensionStore suspensions,
    IMemberAccessStatusReader accessStatuses,
    IClock clock)
{
    public async Task<MemberDetail> GetAsync(string memberId, QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow();
        var m = await members.FindAsync(memberId, forUpdate: false, active: false, cancellationToken).ConfigureAwait(false);
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var now = clock.GetCurrentInstant();
        var today = GymCalendar.ParseDate(GymCalendar.GymDay(branch.TimeZone, now));
        var financials = await store.FinancialsAsync(branch.Id, m.Id, cancellationToken).ConfigureAwait(false);
        var access = await accessStatuses.GetAsync(branch.Id, [m.Id], today, cancellationToken).ConfigureAwait(false);
        var attendance = await store.RecentAttendanceAsync(branch.Id, m.Id, cancellationToken).ConfigureAwait(false);
        var trainers = await store.TrainerHistoryAsync(branch.Id, m.Id, cancellationToken).ConfigureAwait(false);
        var bookings = await store.UpcomingBookingsAsync(branch.Id, m.Id, now, cancellationToken).ConfigureAwait(false);
        var memberships = await store.MembershipsAsync(branch.Id, m.Id, cancellationToken).ConfigureAwait(false);
        var trainer = !currentSession.Require().Can(Permissions.MembersReadAll);
        // Suspensions are for the desk; a trainer gets null.
        var suspended = trainer ? null : await suspensions.ListAsync(branch.Id, m.Id, cancellationToken).ConfigureAwait(false);
        var consent = await store.MessagingConsentAsync(branch.Id, m.Id, cancellationToken).ConfigureAwait(false);
        return new MemberDetail(
            m.Id, m.MemberCode, m.FirstName, m.LastName, trainer ? null : m.Phone, trainer ? null : m.Email, trainer ? null : m.Notes,
            trainer ? null : m.Details,
            m.Status, m.Version, m.AllowDuplicatePhone,
            // It names whose phone it is, so it is hidden with the contact details.
            trainer ? null : m.DuplicatePhoneReason, JsTimestamp.Format(m.CreatedAt), m.Status == "inactive" ? "inactive" : access.GetValueOrDefault(m.Id, "none"),
            attendance.Select(a => new AttendanceItem(a.Id, JsTimestamp.Format(a.CheckedInAt), a.GymDay, a.Source)).ToList(),
            trainers,
            bookings.Select(b => new UpcomingBookingItem(b.Id, b.ClassId, b.ClassName, JsTimestamp.Format(b.StartsAt), b.Status, b.WaitlistSeq)).ToList(),
            trainer ? null : financials.OutstandingMinor,
            trainer ? null : financials.UnallocatedMinor,
            suspended,
            consent ?? MessagingConsent.NeverAsked,
            branch.Currency,
            trainer ? memberships.Select(row => row with { PriceMinor = null }).ToList() : memberships);
    }

    public async Task<MemberHistory> HistoryAsync(string memberId, QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow();
        var m = await members.FindAsync(memberId, forUpdate: false, active: false, cancellationToken).ConfigureAwait(false);
        var events = await store.EventsAsync(m.BranchId, m.Id, cancellationToken).ConfigureAwait(false);
        return new MemberHistory(await store.MembershipsAsync(m.BranchId, m.Id, cancellationToken).ConfigureAwait(false), events);
    }

    public async Task<DeletionRequestList> DeletionRequestsAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("cursor", "limit");
        var pageSize = Input.Limit(query.Get("limit"), 100, 200);
        var filterKey = cursors.FilterKey("deletion-requests");
        var after = cursors.Decode<DeletionRequestCursor>(query.Get("cursor"), filterKey);
        var rows = await store.DeletionRequestsAsync(currentSession.Require().BranchId, after, pageSize + 1, cancellationToken).ConfigureAwait(false);
        var page = cursors.Finalize(rows.ToList(), pageSize, filterKey, row => new DeletionRequestCursor(JsTimestamp.Format(row.CreatedAt), row.Id));
        return new DeletionRequestList(
            page.Items.Select(r => new DeletionRequestItem(r.Id, r.MemberId, r.Status, r.Reason, JsTimestamp.Format(r.CreatedAt))).ToList(), page.NextCursor);
    }
}
