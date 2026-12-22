using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Integrations.Application;

/// <summary>GET /integrations/accounting/export: the receipts and expenses journal as CSV for the enabled profile.</summary>
public sealed class AccountingExports(
    ICurrentSession currentSession,
    IBranchDirectory branches,
    IRequestThrottle throttle,
    IAuditWriter audit,
    IIntegrationStore store,
    IClock clock)
{
    public async Task<AccountingExport> ExecuteAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("from", "to");
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var actor = currentSession.Require();
        await throttle.HitAsync("accounting-export", actor.UserId, 10, ThrottleScope.Global, cancellationToken).ConfigureAwait(false);
        var connector = await store.ProviderAsync(branch.Id, "accounting", forUpdate: false, cancellationToken).ConfigureAwait(false);
        if (connector is not { Enabled: true })
        {
            throw new ForgeProblemException(
                409,
                "accounting-not-configured",
                "Enable an accounting export profile (e.g. tally_gst, zoho_books, xero_csv) in Settings -> Integrations first.");
        }

        var today = GymCalendar.GymDay(branch.TimeZone, clock.GetCurrentInstant());
        var from = string.IsNullOrEmpty(query.Get("from")) ? $"{today[..7]}-01" : Input.Day(IntegrationInput.Element(query.Get("from")!), "from");
        var to = string.IsNullOrEmpty(query.Get("to")) ? today : Input.Day(IntegrationInput.Element(query.Get("to")!), "to");
        if (string.CompareOrdinal(to, from) < 0)
        {
            throw Problem.Invalid("to date cannot precede from date.");
        }

        if (Period.Between(GymCalendar.ParseDate(from), GymCalendar.ParseDate(to), PeriodUnits.Days).Days > 366)
        {
            throw Problem.Invalid("Accounting export window cannot exceed 366 days per download.");
        }

        var entries = await store.JournalAsync(branch.Id, from, to, branch.TimeZone, cancellationToken).ConfigureAwait(false);
        await audit.WriteAsync(
            "accounting.journal_exported",
            "branch",
            actor.BranchId,
            new Dictionary<string, object?> { ["profile"] = connector.Provider, ["fromDay"] = from, ["toDay"] = to, ["rowCount"] = entries.Count },
            cancellationToken: cancellationToken).ConfigureAwait(false);

        List<IReadOnlyList<object?>> rows = [["Profile", "Date", "VoucherType", "Reference", "Party", "AmountMinor", "Currency", "AccountCategory"]];
        rows.AddRange(entries.Select(e => (IReadOnlyList<object?>)[connector.Provider, e.EntryDate, e.EntryType, e.Reference, e.Party, e.AmountMinor, e.Currency, e.MethodOrCategory]));
        return new AccountingExport($"forge-accounting-{connector.Provider}-{from}-to-{to}.csv", rows);
    }
}
