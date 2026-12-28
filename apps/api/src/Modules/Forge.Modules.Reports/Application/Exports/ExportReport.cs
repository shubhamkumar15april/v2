using System.Runtime.CompilerServices;
using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Reports.Application.Analytics;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identity;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Reports.Application.Exports;

/// <summary>
/// GET /reports/{name} (reports.ts <c>report()</c>): same validation order and messages, a 10-per-minute throttle per
/// user and an audit row per export. The database only returns rows; this class adds membership access statuses (the
/// Memberships module's C# port of <c>forge.member_access_status</c>), caps JSON at 2000 rows while counting and
/// totalling all of them (long reports without totals are counted by the database), and shapes the CSV columns.
/// </summary>
public sealed class ExportReport(
    ICurrentSession currentSession,
    IBranchDirectory branches,
    IRequestThrottle throttle,
    IReportStore store,
    IAnalyticsReports analytics,
    IMemberAccessStatusReader accessStatuses,
    IAuditWriter audit,
    IClock clock)
{
    public const int JsonRowLimit = 2000;

    public async Task<ReportResult> ExecuteAsync(string name, QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("from", "to", "format");
        var actor = currentSession.Require();
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        await throttle.HitAsync("reports-read", actor.UserId, 10, ThrottleScope.Global, cancellationToken).ConfigureAwait(false);
        var today = GymCalendar.GymDay(branch.TimeZone, clock.GetCurrentInstant());
        var from = query.Keys.Contains("from") ? Input.Day(Element(query.Get("from")), "from") : GymCalendar.AddDays(today, -29);
        var to = query.Keys.Contains("to") ? Input.Day(Element(query.Get("to")), "to") : today;
        if (string.CompareOrdinal(to, from) < 0)
        {
            throw Problem.Invalid("'to' must be greater than or equal to 'from'.");
        }

        var requested = query.Get("format");
        var format = Input.Choice(Element(string.IsNullOrEmpty(requested) ? "json" : requested), "format", ["json", "csv", "xlsx"]);
        if (Period.Between(GymCalendar.ParseDate(from), GymCalendar.ParseDate(to), PeriodUnits.Days).Days > 731)
        {
            throw Problem.Invalid("Reports support a maximum window of 731 days per request.");
        }

        if (format == "xlsx")
        {
            return await WorkbookAsync(name, actor, from, to, cancellationToken).ConfigureAwait(false);
        }

        if (!ReportSpec.All.TryGetValue(name, out var spec))
        {
            throw Problem.Invalid("Unknown report.");
        }

        var report = new ReportQuery(name, branch, from, to, today, format == "csv");
        // From the rollups when they are on; any failure falls back to the ledgers, with the same figures.
        var months = name == "monthly_accounts" && (analytics.InsightsEnabled || !report.Csv)
            ? await analytics.MonthlyAccountsAsync(actor, from, to, cancellationToken).ConfigureAwait(false)
            : null;
        if (analytics.InsightsEnabled)
        {
            report = report with { Rollup = months };
        }

        var rows = await RowsAsync(report, cancellationToken).ConfigureAwait(false);
        if (report.Csv)
        {
            await audit.WriteAsync("report.exported", "report", name, Metadata(("format", format)), cancellationToken: cancellationToken)
                .ConfigureAwait(false);
            return new ReportCsv(spec.FileName(report), CsvRowsAsync(spec, rows, CancellationToken.None));
        }

        var document = ReportSpec.Extra(report);
        if (name == "cash_summary")
        {
            var (gross, refunds) = await store.CashTotalsAsync(branch.Id, from, to, branch.TimeZone, cancellationToken).ConfigureAwait(false);
            (document["grossPaymentsMinor"], document["refundsMinor"], document["netCashMinor"]) = (gross, refunds, gross - refunds);
        }
        else if (name == "lead_funnel")
        {
            document["activitiesCount"] = await store.LeadActivitiesCountAsync(branch.Id, from, to, branch.TimeZone, cancellationToken).ConfigureAwait(false);
        }
        else if (name == "monthly_accounts")
        {
            if (report.Rollup is { } rollup)
            {
                document["rolledUpAt"] = rollup.RolledUpAt;
            }

            document["excelAvailable"] = months is not null;
        }

        var omitted = spec.JsonOmits ?? [];
        var totals = (spec.Totals ?? []).Select(t => (t.Name, Index: IndexOf(spec, t.Key))).ToArray();
        var sums = new long[totals.Length];
        var items = new List<Dictionary<string, object?>>();
        var count = 0;
        await foreach (var row in rows.WithCancellation(cancellationToken).ConfigureAwait(false))
        {
            count++;
            for (var t = 0; t < totals.Length; t++)
            {
                if (row[totals[t].Index] is long amount)
                {
                    sums[t] += amount;
                }
            }

            if (items.Count < JsonRowLimit)
            {
                var item = new Dictionary<string, object?>(StringComparer.Ordinal);
                for (var i = 0; i < spec.Keys.Count; i++)
                {
                    if (!omitted.Contains(spec.Keys[i]))
                    {
                        item[spec.Keys[i]] = row[i];
                    }
                }

                items.Add(item);
            }
        }

        if (count == JsonRowLimit)
        {
            // Perhaps only the first rows were read; a shorter report is already counted.
            count = await store.CountAsync(report, cancellationToken).ConfigureAwait(false) ?? count;
        }

        document[spec.ArrayName] = items;
        for (var t = 0; t < totals.Length; t++)
        {
            document[totals[t].Name] = sums[t];
        }

        await audit.WriteAsync(
            "report.exported", "report", name, Metadata(("format", format), ("rowCount", count)), cancellationToken: cancellationToken)
            .ConfigureAwait(false);
        return new ReportJson(document, count);
    }

    /// <summary>Excel for Accounts by month. The other reports name people, whom the analytics service may not see.</summary>
    private async Task<ReportWorkbook> WorkbookAsync(
        string name, AuthenticatedSession actor, string from, string to, CancellationToken cancellationToken)
    {
        if (name != "monthly_accounts")
        {
            throw Problem.Invalid("Excel is only available for Accounts by month.");
        }

        var file = await analytics.WorkbookAsync(actor, from, to, cancellationToken).ConfigureAwait(false)
            ?? throw new ForgeProblemException(503, ProblemCodes.ServiceUnavailable, "The Excel file is not available right now. Download the CSV file instead.");
        await audit.WriteAsync("report.exported", "report", name, Metadata(("format", "xlsx")), cancellationToken: cancellationToken)
            .ConfigureAwait(false);
        return new ReportWorkbook($"forge-monthly-accounts-{from}-to-{to}.xlsx", file);
    }

    /// <summary>The store's rows; membership status rows get their access status appended here.</summary>
    private async Task<IAsyncEnumerable<object?[]>> RowsAsync(ReportQuery report, CancellationToken cancellationToken)
    {
        var rows = store.RowsAsync(report, cancellationToken);
        if (report.Name != "membership_status")
        {
            return rows;
        }

        var members = new List<object?[]>();
        await foreach (var row in rows.ConfigureAwait(false))
        {
            members.Add(row);
        }

        var statuses = await accessStatuses.GetAsync(
            report.Branch.Id, members.Select(m => (string)m[0]!).ToList(), GymCalendar.ParseDate(report.Today), cancellationToken).ConfigureAwait(false);
        return ReplayAsync(members.Select(m => (object?[])[m[0], m[1], m[2], statuses.GetValueOrDefault((string)m[0]!)]));
    }

    private static async IAsyncEnumerable<object?[]> ReplayAsync(IEnumerable<object?[]> rows)
    {
        foreach (var row in rows)
        {
            yield return row;
        }

        await Task.CompletedTask.ConfigureAwait(false);
    }

    private static async IAsyncEnumerable<IReadOnlyList<object?>> CsvRowsAsync(
        ReportSpec spec, IAsyncEnumerable<object?[]> rows, [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        yield return spec.CsvColumns.Select(c => (object?)c.Title).ToList();
        var indexes = spec.CsvColumns.Select(c => IndexOf(spec, c.Key)).ToArray();
        await foreach (var row in rows.WithCancellation(cancellationToken).ConfigureAwait(false))
        {
            yield return indexes.Select(i => row[i]).ToList();
        }
    }

    private static int IndexOf(ReportSpec spec, string key)
    {
        for (var i = 0; i < spec.Keys.Count; i++)
        {
            if (spec.Keys[i] == key)
            {
                return i;
            }
        }

        throw new InvalidOperationException($"Report key {key} is not defined.");
    }

    private static JsonElement Element(string? value) => JsonSerializer.SerializeToElement(value);

    private static Dictionary<string, object?> Metadata(params (string Key, object? Value)[] entries) =>
        entries.ToDictionary(e => e.Key, e => e.Value, StringComparer.Ordinal);
}
