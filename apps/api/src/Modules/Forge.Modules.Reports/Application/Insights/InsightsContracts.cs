using System.Text.Json.Serialization;

namespace Forge.Modules.Reports.Application.Insights;

/// <summary>Check-ins on one gym day.</summary>
public sealed record AttendancePoint(string Day, int Count);

/// <summary>Payments less refunds on one gym day.</summary>
public sealed record MoneyPoint(string Day, long NetCashCollectedMinor);

/// <summary>The totals of the same number of days just before the period.</summary>
public sealed record InsightsPrevious(
    string FromDay,
    string ToDay,
    long GrossPaymentsMinor,
    long RefundsMinor,
    long NetCashCollectedMinor,
    long NetExpensesMinor,
    int CheckInsCount);

/// <summary><c>GET /insights/summary</c>: cash, expenses and attendance for a period ending today (branch time zone).</summary>
public sealed record InsightsSummary(
    string Period,
    string FromDay,
    string ToDay,
    string Currency,
    long GrossPaymentsMinor,
    long RefundsMinor,
    long NetCashCollectedMinor,
    long NetExpensesMinor,
    int CheckInsCount,
    IReadOnlyList<AttendancePoint> AttendanceSeries,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<MoneyPoint>? MoneySeries,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] InsightsPrevious? Previous,
    string Source,
    string Limitations,
    AttentionList Attention);

/// <summary>Rule-based counts of items needing attention today: overdue maintenance, open incidents, due lead follow-ups.</summary>
public sealed record AttentionList(
    string RuleLabel, int OverdueMaintenanceCount, int OpenReconciliationIncidentsCount, int DueLeadFollowUpsCount);

/// <summary>What the ledgers say about a period, and what needs attention on its last day.</summary>
public sealed record LiveInsights(IReadOnlyList<InsightsDay> Days, AttentionList Attention);

/// <summary>The totals of a gym day on which something was recorded.</summary>
public sealed record InsightsDay(string Day, long Payments, long Refunds, long Expenses, int Visits);

/// <summary>Payments and refunds received in a period.</summary>
public sealed record CashTotals(long GrossPaymentsMinor, long RefundsMinor);
