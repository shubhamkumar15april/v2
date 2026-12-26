using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Organization.Application.Shifts;

public sealed record StaffShift(
    string Id, string UserId, string UserName, string Role, string StartsAt, string EndsAt, string? Note, string CreatedBy, string CreatedAt);

/// <summary><c>GET /shifts</c>: <paramref name="From"/> and <paramref name="To"/> echo the period that was read.</summary>
public sealed record StaffShiftList(string From, string To, IReadOnlyList<StaffShift> Items, string? NextCursor);

/// <summary>Keyset of the shift list: start time, then id.</summary>
public sealed record ShiftCursor(string StartsAt, string Id);

public sealed record NewShift(
    string Id, string BranchId, string UserId, Instant StartsAt, Instant EndsAt, string? Note, string CreatedBy, Instant CreatedAt);

public sealed record ShiftRow(string Id, string UserId, Instant EndsAt);

/// <summary>Shift rows (backoffice.ts SQL).</summary>
public interface IShiftStore
{
    /// <summary>Shifts overlapping the period, by start time.</summary>
    Task<IReadOnlyList<StaffShift>> ListAsync(string branchId, Instant from, Instant until, ShiftCursor? after, int take, CancellationToken cancellationToken);

    Task<StaffShift> GetAsync(string shiftId, CancellationToken cancellationToken);

    Task<bool> IsActiveStaffAsync(string branchId, string userId, CancellationToken cancellationToken);

    /// <summary>The exclusion constraint <c>excl_staff_shifts_overlap</c> turns an overlapping shift into a 409.</summary>
    Task InsertAsync(NewShift shift, CancellationToken cancellationToken);

    Task<ShiftRow?> FindAsync(string branchId, string shiftId, CancellationToken cancellationToken);

    /// <summary>Deletes the shift; false when another request already did.</summary>
    Task<bool> DeleteAsync(string branchId, string shiftId, CancellationToken cancellationToken);
}

/// <summary>Staff shifts (WF-43, backoffice.ts): list, plan and delete.</summary>
public sealed class StaffShifts(
    ICurrentSession currentSession, IKeysetCursorCodec cursors, IShiftStore store, IUnitOfWork unitOfWork, IAuditWriter audit, IClock clock)
{
    private static readonly Duration DefaultPeriod = Duration.FromDays(14);
    private static readonly Duration LongestPeriod = Duration.FromDays(62);
    private static readonly Duration LongestShift = Duration.FromHours(16);

    public async Task<StaffShiftList> ListAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("from", "to", "cursor", "limit");
        var actor = currentSession.Require();
        var from = QueryInstant(query, "from") ?? clock.GetCurrentInstant() - Duration.FromDays(1);
        var to = QueryInstant(query, "to") ?? from + DefaultPeriod;
        if (to <= from)
        {
            throw Problem.Invalid("to must be after from.");
        }

        if (to - from > LongestPeriod)
        {
            throw Problem.Invalid("A shift range can cover at most 62 days.");
        }

        var pageSize = Input.Limit(query.Get("limit"), 100, 200);
        var filterKey = cursors.FilterKey("shifts", query.Get("from"), query.Get("to"));
        var after = cursors.Decode<ShiftCursor>(query.Get("cursor"), filterKey);
        var rows = await store.ListAsync(actor.BranchId, from, to, after, pageSize + 1, cancellationToken).ConfigureAwait(false);
        var page = cursors.Finalize(rows.ToList(), pageSize, filterKey, row => new ShiftCursor(row.StartsAt, row.Id));
        return new StaffShiftList(JsTimestamp.Format(from), JsTimestamp.Format(to), page.Items, page.NextCursor);
    }

    public Task<StaffShift> CreateAsync(JsonElement input, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        var userId = Input.RequiredString(Input.Get(input, "userId"), "userId", 64);
        var startsAt = JsTimestamp.Parse(Input.Instant(Input.Get(input, "startsAt"), "startsAt"));
        var endsAt = JsTimestamp.Parse(Input.Instant(Input.Get(input, "endsAt"), "endsAt"));
        var note = Input.Optional(Input.Get(input, "note"), "note", 200);
        if (endsAt <= startsAt)
        {
            throw Problem.Invalid("endsAt must be after startsAt.");
        }

        if (endsAt - startsAt > LongestShift)
        {
            throw Problem.Invalid("A shift can last at most 16 hours.");
        }

        return unitOfWork.InTransactionAsync(
            async ct =>
            {
                if (!await store.IsActiveStaffAsync(actor.BranchId, userId, ct).ConfigureAwait(false))
                {
                    throw Problem.Invalid("userId must be an active staff member of this branch.");
                }

                var id = ForgeId.New("shf");
                await store.InsertAsync(new NewShift(id, actor.BranchId, userId, startsAt, endsAt, note, actor.UserId, clock.GetCurrentInstant()), ct)
                    .ConfigureAwait(false);
                await audit.WriteAsync(
                    "shift.created",
                    "staff_shift",
                    id,
                    new Dictionary<string, object?> { ["userId"] = userId, ["startsAt"] = JsTimestamp.Format(startsAt), ["endsAt"] = JsTimestamp.Format(endsAt) },
                    cancellationToken: ct).ConfigureAwait(false);
                return await store.GetAsync(id, ct).ConfigureAwait(false);
            },
            cancellationToken);
    }

    public Task DeleteAsync(string shiftId, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        return unitOfWork.InTransactionAsync(
            async ct =>
            {
                var shift = await store.FindAsync(actor.BranchId, shiftId, ct).ConfigureAwait(false) ?? throw Problem.Missing("Shift not found.");
                if (shift.EndsAt <= clock.GetCurrentInstant())
                {
                    throw Problem.Conflict("A shift that has ended cannot be deleted.");
                }

                if (!await store.DeleteAsync(actor.BranchId, shift.Id, ct).ConfigureAwait(false))
                {
                    throw Problem.Missing("Shift not found.");
                }

                await audit.WriteAsync(
                    "shift.deleted", "staff_shift", shift.Id, new Dictionary<string, object?> { ["userId"] = shift.UserId }, cancellationToken: ct)
                    .ConfigureAwait(false);
                return true;
            },
            cancellationToken);
    }

    private static Instant? QueryInstant(QueryValues query, string key) =>
        query.Get(key) is { Length: > 0 } raw ? JsTimestamp.Parse(Input.Instant(JsonSerializer.SerializeToElement(raw), key)) : null;
}
