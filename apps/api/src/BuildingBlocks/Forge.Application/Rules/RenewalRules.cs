namespace Forge.Application.Rules;

/// <summary>
/// When a plan is due for renewal: the one place that says so, as SQL. The renewals list, the dashboard count, the Members
/// filter, the renewals report, the alerts, the branch overview and the auto-renew run all use it, so they agree on who is
/// due. In the web app: services/renewal-rules.ts (keep the two alike).
/// </summary>
public static class RenewalRules
{
    /// <summary>How many days before and after the end of a plan it counts as due: the branch's policy, 14 days unless changed.</summary>
    /// <param name="branch">The branch id, as SQL.</param>
    public static string WindowSql(string branch = "$1") =>
        $"coalesce((SELECT (w.value->>'renewalWindowDays')::int FROM forge.settings w WHERE w.branch_id={branch} AND w.key='policies'),14)";

    /// <summary>
    /// The plan ends or ended within the window, on either side of today, nobody cancelled or renewed it, its member is still a
    /// member of the gym, and it is the member's last: somebody who has a newer plan needs no reminder about an older one, also
    /// when the two were not linked as a renewal.
    /// </summary>
    /// <param name="plan">The alias of <c>forge.memberships</c> in the query.</param>
    /// <param name="today">The branch's gym day, as SQL.</param>
    /// <param name="days">The window in days, as SQL; the policy of branch $1 when left out.</param>
    public static string DueSql(string plan, string today, string? days = null)
    {
        var window = days ?? WindowSql();
        return $"""
            {plan}.status IN ('active','expired') AND {plan}.end_date BETWEEN {today}-{window} AND {today}+{window}
              AND {plan}.cancel_effective_date IS NULL
              AND NOT EXISTS (SELECT 1 FROM forge.memberships nx WHERE nx.previous_membership_id={plan}.id)
              AND EXISTS (SELECT 1 FROM forge.members rm WHERE rm.id={plan}.member_id AND rm.branch_id={plan}.branch_id
                AND rm.status NOT IN ('anonymized','inactive'))
              AND NOT EXISTS (SELECT 1 FROM forge.memberships lp WHERE lp.branch_id={plan}.branch_id AND lp.member_id={plan}.member_id
                AND lp.status IN ('active','expired') AND lp.cancel_effective_date IS NULL
                AND (lp.end_date>{plan}.end_date OR (lp.end_date={plan}.end_date AND lp.id<{plan}.id)))
            """;
    }

    /// <summary>The plan is due and still runs, today included. What the auto-renew run renews, if it is switched on for the plan.</summary>
    public static string EndingSoonSql(string plan, string today, string? days = null) =>
        $"{plan}.status='active' AND {plan}.end_date>={today} AND {DueSql(plan, today, days)}";
}
