namespace Forge.Application.Rules;

/// <summary>
/// What several modules must say alike about a member, as SQL. In the web app: services/member-records.ts,
/// features/member-status.ts and services/door-access.ts (keep them alike).
/// </summary>
public static class MemberRules
{
    /// <summary>How many days a plan of branch $1 still lets its member in after it ended; 0 unless the policy says more.</summary>
    public const string GraceDaysSql =
        "greatest(coalesce((SELECT (st.value->>'graceDays')::int FROM forge.settings st WHERE st.branch_id=$1 AND st.key='policies'),0),0)";

    /// <summary>
    /// The access status of every member of branch $1 on day $2, in one pass over its memberships: for figures and reports
    /// about the whole branch. Columns: id, status.
    /// </summary>
    public const string BranchStatusSql = $"""
        SELECT m.id,CASE
            WHEN m.status='inactive' THEN 'inactive'
            WHEN bool_or(s.status='active' AND s.start_date<=$2::date AND s.end_date+grace.days>=$2::date) THEN 'active'
            WHEN bool_or(s.status='frozen') THEN 'frozen'
            WHEN bool_or(s.status='scheduled' AND s.start_date>$2::date) THEN 'scheduled'
            WHEN count(s.id)>0 THEN 'expired'
            ELSE 'none' END AS status
          FROM forge.members m
          CROSS JOIN (SELECT {GraceDaysSql} AS days) grace
          LEFT JOIN forge.memberships s ON s.branch_id=m.branch_id AND s.member_id=m.id
          WHERE m.branch_id=$1 AND m.status<>'anonymized' GROUP BY m.id
        """;

    /// <summary>
    /// Member $2 of branch $1 as a door device needs them on day $3: code, names, status, and the first and last day of the
    /// plan that lets them in (both null without one, and while they are suspended).
    /// </summary>
    public const string DoorAccessSql = $"""
        SELECT m.member_code, m.first_name, m.last_name, m.status, ms.start_date::text, ms.end_date::text
        FROM forge.members m
        LEFT JOIN LATERAL (
          SELECT start_date, end_date + g.days AS end_date FROM forge.memberships
          CROSS JOIN (SELECT {GraceDaysSql} AS days) g
          WHERE branch_id = $1 AND member_id = m.id AND status = 'active' AND start_date <= $3::date AND end_date + g.days >= $3::date
          AND NOT EXISTS (SELECT 1 FROM forge.member_suspensions sp WHERE sp.branch_id = $1 AND sp.member_id = m.id AND sp.lifted_at IS NULL)
          ORDER BY end_date DESC LIMIT 1
        ) ms ON true
        WHERE m.branch_id = $1 AND m.id = $2
        """;

    /// <summary>The personal details a member may take with them, for their own download and for the owner's privacy export.</summary>
    public static IReadOnlyList<string> PersonalDataColumns { get; } = ["member_code", "first_name", "last_name", "phone", "email", "status"];
}
