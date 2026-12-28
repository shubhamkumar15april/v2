using Forge.Application.Abstractions;
using Forge.Modules.Reports.Application.Analytics;

namespace Forge.Modules.Reports.Application.Exports;

/// <summary>A validated report request (reports.ts <c>report()</c>).</summary>
public sealed record ReportQuery(string Name, BranchInfo Branch, string From, string To, string Today, bool Csv)
{
    /// <summary>Accounts by month from the rollups (ADR 0009), or null to add up the ledgers.</summary>
    public RollupMonths? Rollup { get; init; }
}

/// <summary>The outcome of a report request.</summary>
public abstract record ReportResult;

/// <summary>The JSON document (at most 2000 rows) and the full row count.</summary>
public sealed record ReportJson(IReadOnlyDictionary<string, object?> Document, int RowCount) : ReportResult;

/// <summary>CSV rows, header first, streamed from the database.</summary>
public sealed record ReportCsv(string FileName, IAsyncEnumerable<IReadOnlyList<object?>> Rows) : ReportResult;

/// <summary>An Excel workbook.</summary>
public sealed record ReportWorkbook(string FileName, byte[] File) : ReportResult;

/// <summary>
/// Plain report queries. Rows come back in <see cref="ReportSpec.Keys"/> order with values as JSON-ready types:
/// strings (dates as YYYY-MM-DD, timestamps as millisecond ISO), whole numbers, or null.
/// </summary>
public interface IReportStore
{
    /// <summary>The rows; for JSON at most <see cref="ExportReport.JsonRowLimit"/> of a report that <see cref="CountAsync"/> can count.</summary>
    IAsyncEnumerable<object?[]> RowsAsync(ReportQuery query, CancellationToken cancellationToken);

    /// <summary>All rows of a long report, counted without reading them; null for a report that <see cref="RowsAsync"/> returns whole.</summary>
    Task<int?> CountAsync(ReportQuery query, CancellationToken cancellationToken);

    Task<(long GrossPaymentsMinor, long RefundsMinor)> CashTotalsAsync(
        string branchId, string fromDay, string toDay, string timeZone, CancellationToken cancellationToken);

    Task<int> LeadActivitiesCountAsync(string branchId, string fromDay, string toDay, string timeZone, CancellationToken cancellationToken);
}
