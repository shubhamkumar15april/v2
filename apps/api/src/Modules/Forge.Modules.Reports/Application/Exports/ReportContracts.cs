using Forge.Application.Abstractions;

namespace Forge.Modules.Reports.Application.Exports;

/// <summary>A validated report request (reports.ts <c>report()</c>).</summary>
public sealed record ReportQuery(string Name, BranchInfo Branch, string From, string To, string Today, bool Csv);

/// <summary>The outcome of a report request.</summary>
public abstract record ReportResult;

/// <summary>The JSON document (at most 2000 rows) and the full row count.</summary>
public sealed record ReportJson(IReadOnlyDictionary<string, object?> Document, int RowCount) : ReportResult;

/// <summary>CSV rows, header first, streamed from the database.</summary>
public sealed record ReportCsv(string FileName, IAsyncEnumerable<IReadOnlyList<object?>> Rows) : ReportResult;

/// <summary>
/// Plain report queries. Rows come back in <see cref="ReportSpec.Keys"/> order with values as JSON-ready types:
/// strings (dates as YYYY-MM-DD, timestamps as millisecond ISO), whole numbers, or null.
/// </summary>
public interface IReportStore
{
    IAsyncEnumerable<object?[]> RowsAsync(ReportQuery query, CancellationToken cancellationToken);

    Task<(long GrossPaymentsMinor, long RefundsMinor)> CashTotalsAsync(
        string branchId, string fromDay, string toDay, string timeZone, CancellationToken cancellationToken);

    Task<int> LeadActivitiesCountAsync(string branchId, string fromDay, string toDay, string timeZone, CancellationToken cancellationToken);
}
