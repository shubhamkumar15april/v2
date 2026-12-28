using System.Globalization;
using Forge.SharedKernel.Common;

namespace Forge.Modules.Reports.Application.Insights;

/// <summary>Period arithmetic from <c>insights()</c> in reports.ts.</summary>
public static class InsightsPeriod
{
    public static IReadOnlyList<string> All { get; } = ["7d", "30d", "90d", "ytd"];

    /// <summary>
    /// First day of the period ending <paramref name="toDay"/>: the last N days inclusive, or for <c>ytd</c> the start of
    /// the financial year (which begins in <paramref name="financialYearStartMonth"/>).
    /// </summary>
    public static string FromDay(string period, string toDay, int financialYearStartMonth)
    {
        ArgumentNullException.ThrowIfNull(period);
        ArgumentNullException.ThrowIfNull(toDay);
        if (period == "ytd")
        {
            var year = int.Parse(toDay[..4], CultureInfo.InvariantCulture);
            var month = int.Parse(toDay[5..7], CultureInfo.InvariantCulture);
            var startYear = year - (month < financialYearStartMonth ? 1 : 0);
            return string.Create(CultureInfo.InvariantCulture, $"{startYear}-{financialYearStartMonth:00}-01");
        }

        var days = int.Parse(period[..^1], CultureInfo.InvariantCulture);
        return GymCalendar.AddDays(toDay, 1 - days);
    }

    /// <summary>First day of the same number of days just before <paramref name="fromDay"/>; null for <c>ytd</c>.</summary>
    public static string? PreviousFromDay(string period, string fromDay)
    {
        ArgumentNullException.ThrowIfNull(period);
        return period == "ytd" ? null : GymCalendar.AddDays(fromDay, -int.Parse(period[..^1], CultureInfo.InvariantCulture));
    }
}
