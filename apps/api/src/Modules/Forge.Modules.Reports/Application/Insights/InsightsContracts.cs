namespace Forge.Modules.Reports.Application.Insights;

/// <summary>Check-ins on one gym day.</summary>
public sealed record AttendancePoint(string Day, int Count);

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
    string Source,
    string Limitations,
    AttentionList Attention);

/// <summary>Rule-based counts of items needing attention today: overdue maintenance, open incidents, due lead follow-ups.</summary>
public sealed record AttentionList(
    string RuleLabel, int OverdueMaintenanceCount, int OpenReconciliationIncidentsCount, int DueLeadFollowUpsCount);

/// <summary>Payments and refunds received in a period.</summary>
public sealed record CashTotals(long GrossPaymentsMinor, long RefundsMinor);
