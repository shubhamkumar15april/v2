using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Billing.Application.CashDesk;

/// <summary>A cash session as every cash-desk operation returns it.</summary>
public sealed record CashSession(
    string Id,
    string Status,
    string Currency,
    long OpeningFloatMinor,
    string OpenedBy,
    string OpenedAt,
    long CashInMinor,
    long CashOutMinor,
    long ExpectedMinor,
    long? CountedMinor,
    long? VarianceMinor,
    string? CloseNote,
    string? ClosedBy,
    string? ClosedAt);

/// <summary><c>GET /cash-desk</c>: the open session with live totals, and the closed ones among the newest 15.</summary>
public sealed record CashDeskState(CashSession? Current, IReadOnlyList<CashSession> Recent);

/// <summary>A <c>cash_sessions</c> row; the totals are stored when the session closes.</summary>
public sealed record CashSessionRow(
    string Id, string Status, string Currency, long OpeningFloatMinor, string OpenedBy, Instant OpenedAt, long? CashInMinor, long? CashOutMinor,
    long? ExpectedMinor, long? CountedMinor, long? VarianceMinor, string? CloseNote, string? ClosedBy, Instant? ClosedAt);

/// <summary>Cash received, and refunds of cash payments, in a period.</summary>
public sealed record CashMovements(long CashIn, long CashOut);

public sealed record CashClosing(
    string SessionId, CashMovements Movements, long ExpectedMinor, long CountedMinor, long VarianceMinor, string? Note, string ClosedBy, Instant ClosedAt);

/// <summary>Cash session persistence (backoffice.ts SQL).</summary>
public interface ICashDeskStore
{
    /// <summary>The newest 15 sessions of the branch.</summary>
    Task<IReadOnlyList<CashSessionRow>> RecentAsync(string branchId, CancellationToken cancellationToken);

    /// <summary>The open session, row-locked; null when the desk is closed.</summary>
    Task<CashSessionRow?> LockOpenAsync(string branchId, CancellationToken cancellationToken);

    /// <summary>Cash movements from <paramref name="from"/> (inclusive) to <paramref name="until"/> (exclusive).</summary>
    Task<CashMovements> MovementsAsync(string branchId, Instant from, Instant until, CancellationToken cancellationToken);

    Task InsertAsync(string sessionId, string branchId, string currency, long openingFloatMinor, string openedBy, Instant openedAt, CancellationToken cancellationToken);

    Task CloseAsync(CashClosing closing, CancellationToken cancellationToken);
}

/// <summary>
/// Daily opening and closing of the cash desk (WF-57/58, backoffice.ts). One session is open per branch. Closing
/// expects the float plus cash in minus cash refunds, and needs a note when the count differs.
/// </summary>
public sealed class CashDesks(
    ICurrentSession currentSession,
    IBranchDirectory branches,
    ICashDeskStore store,
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    IClock clock)
{
    public async Task<CashDeskState> GetAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow();
        var actor = currentSession.Require();
        var rows = await store.RecentAsync(actor.BranchId, cancellationToken).ConfigureAwait(false);
        CashSession? current = null;
        if (rows.FirstOrDefault(row => row.Status == "open") is { } open)
        {
            current = View(open, await store.MovementsAsync(actor.BranchId, open.OpenedAt, clock.GetCurrentInstant(), cancellationToken).ConfigureAwait(false));
        }

        return new CashDeskState(current, rows.Where(row => row.Status == "closed").Select(row => View(row)).ToList());
    }

    /// <summary><c>PUT /cash-desk</c>: <c>open</c> with the opening float, or <c>closed</c> with the counted cash.</summary>
    public Task<CashSession> SetAsync(JsonElement input, CancellationToken cancellationToken) =>
        Input.Choice(Input.Get(input, "status"), "status", ["open", "closed"]) == "open"
            ? OpenAsync(input, cancellationToken)
            : CloseAsync(input, cancellationToken);

    private async Task<CashSession> OpenAsync(JsonElement input, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        var openingFloat = Input.WholeNumber(Input.Get(input, "openingFloatMinor"), "openingFloatMinor", 0, 1_000_000_000);
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        return await unitOfWork.InTransactionAsync(
            async ct =>
            {
                if (await store.LockOpenAsync(branch.Id, ct).ConfigureAwait(false) is not null)
                {
                    throw Problem.Conflict("The cash desk is already open.", "cash-session-open");
                }

                var id = ForgeId.New("csh");
                var now = clock.GetCurrentInstant();
                await store.InsertAsync(id, branch.Id, branch.Currency, openingFloat, actor.UserId, now, ct).ConfigureAwait(false);
                await audit.WriteAsync(
                    "cash.opened", "cash_session", id, new Dictionary<string, object?> { ["openingFloatMinor"] = openingFloat }, cancellationToken: ct)
                    .ConfigureAwait(false);
                return View(
                    new CashSessionRow(id, "open", branch.Currency, openingFloat, actor.UserId, now, null, null, null, null, null, null, null, null),
                    new CashMovements(0, 0));
            },
            cancellationToken).ConfigureAwait(false);
    }

    private Task<CashSession> CloseAsync(JsonElement input, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        var counted = Input.WholeNumber(Input.Get(input, "countedMinor"), "countedMinor", 0, 10_000_000_000);
        var note = Input.Optional(Input.Get(input, "note"), "note", 500);
        return unitOfWork.InTransactionAsync(
            async ct =>
            {
                var open = await store.LockOpenAsync(actor.BranchId, ct).ConfigureAwait(false)
                    ?? throw Problem.Conflict("The cash desk is not open.", "cash-session-closed");
                var closedAt = clock.GetCurrentInstant();
                var movements = await store.MovementsAsync(actor.BranchId, open.OpenedAt, closedAt, ct).ConfigureAwait(false);
                var expected = open.OpeningFloatMinor + movements.CashIn - movements.CashOut;
                var variance = counted - expected;
                if (variance != 0 && note is null)
                {
                    throw Problem.Invalid("note is required when the counted cash differs from the expected cash.");
                }

                await store.CloseAsync(new CashClosing(open.Id, movements, expected, counted, variance, note, actor.UserId, closedAt), ct).ConfigureAwait(false);
                await audit.WriteAsync(
                    "cash.closed",
                    "cash_session",
                    open.Id,
                    new Dictionary<string, object?> { ["expected"] = expected, ["counted"] = counted, ["variance"] = variance },
                    cancellationToken: ct).ConfigureAwait(false);
                return View(open with
                {
                    Status = "closed",
                    CashInMinor = movements.CashIn,
                    CashOutMinor = movements.CashOut,
                    ExpectedMinor = expected,
                    CountedMinor = counted,
                    VarianceMinor = variance,
                    CloseNote = note,
                    ClosedBy = actor.UserId,
                    ClosedAt = closedAt,
                });
            },
            cancellationToken);
    }

    /// <summary><c>cashView()</c>: live totals for the open session, the stored ones once it is closed.</summary>
    private static CashSession View(CashSessionRow row, CashMovements? live = null) => new(
        row.Id,
        row.Status,
        row.Currency,
        row.OpeningFloatMinor,
        row.OpenedBy,
        JsTimestamp.Format(row.OpenedAt),
        live?.CashIn ?? row.CashInMinor ?? 0,
        live?.CashOut ?? row.CashOutMinor ?? 0,
        live is null ? row.ExpectedMinor ?? 0 : row.OpeningFloatMinor + live.CashIn - live.CashOut,
        row.CountedMinor,
        row.VarianceMinor,
        row.CloseNote,
        row.ClosedBy,
        JsTimestamp.Format(row.ClosedAt));
}
