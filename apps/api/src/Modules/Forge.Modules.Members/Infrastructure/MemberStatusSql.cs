namespace Forge.Modules.Members.Infrastructure;

/// <summary>
/// The access status of the members in a list, as SQL over <c>forge.members m</c>. $1 is the branch and $3 its gym day.
/// Same rule as the Memberships module's <c>MemberAccess.Status</c>, plus <c>inactive</c> for a member marked as having
/// left (WF-04). Each filter has its own condition, so PostgreSQL can look members up by index and stop at a full page;
/// comparing the worked-out status made it work that out for the whole branch.
/// </summary>
internal static class MemberStatusSql
{
    private const string OfMember = "EXISTS (SELECT 1 FROM forge.memberships s WHERE s.branch_id=$1 AND s.member_id=m.id";

    private const string Running = OfMember + """
         AND s.status='active' AND s.start_date<=$3::date
          AND s.end_date+greatest(coalesce((SELECT (st.value->>'graceDays')::int FROM forge.settings st
            WHERE st.branch_id=$1 AND st.key='policies'),0),0)>=$3::date)
        """;

    private const string Frozen = OfMember + " AND s.status='frozen')";
    private const string Upcoming = OfMember + " AND s.status='scheduled' AND s.start_date>$3::date)";
    private const string Any = OfMember + ")";
    private const string Here = "m.status<>'inactive'";

    /// <summary>The status of one member; the first match wins.</summary>
    public const string Status = $"""
        CASE WHEN m.status='inactive' THEN 'inactive' WHEN {Running} THEN 'active' WHEN {Frozen} THEN 'frozen'
          WHEN {Upcoming} THEN 'scheduled' WHEN {Any} THEN 'expired' ELSE 'none' END
        """;

    /// <summary>
    /// The condition of each value of <c>GET /members?status=</c>. Without a status, members marked inactive show up in a
    /// search ($2) but not in the everyday list. <c>not_active</c> is every member without a running or upcoming plan.
    /// </summary>
    public static string Filter(string? status) => status switch
    {
        null => $"({Here} OR $2::text IS NOT NULL)",
        "active" => $"{Here} AND {Running}",
        "frozen" => $"{Here} AND NOT {Running} AND {Frozen}",
        "scheduled" => $"{Here} AND NOT {Running} AND NOT {Frozen} AND {Upcoming}",
        "expired" => $"{Here} AND NOT {Running} AND NOT {Frozen} AND NOT {Upcoming} AND {Any}",
        "none" => $"{Here} AND NOT {Any}",
        "inactive" => "m.status='inactive'",
        "not_active" => $"(m.status='inactive' OR (NOT {Running} AND ({Frozen} OR NOT {Upcoming})))",
        _ => throw new ArgumentOutOfRangeException(nameof(status), status, "Unknown member status filter."),
    };
}
