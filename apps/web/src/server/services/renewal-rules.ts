// When a plan is due for renewal: the one place that says so, as SQL. The renewals list, the dashboard count, the
// Members filter, the renewals report, the alerts, the branch overview and the auto-renew run all use it, so they agree
// on who is due. In .NET: Forge.Application.Rules.RenewalRules. tests/database/business-rules.test.ts compares the screens.

/** How many days before and after the end of a plan it counts as due: the branch's policy, 14 days unless changed. */
export const renewalWindowSql = (branch = "$1") =>
  `coalesce((SELECT (w.value->>'renewalWindowDays')::int FROM forge.settings w WHERE w.branch_id=${branch} AND w.key='policies'),14)`;

/** Nobody cancelled or renewed the plan yet, and its member is still a member of the gym. */
const renewable = (plan: string) => `${plan}.cancel_effective_date IS NULL
  AND NOT EXISTS (SELECT 1 FROM forge.memberships nx WHERE nx.previous_membership_id=${plan}.id)
  AND EXISTS (SELECT 1 FROM forge.members rm WHERE rm.id=${plan}.member_id AND rm.branch_id=${plan}.branch_id
    AND rm.status NOT IN ('anonymized','inactive'))`;

interface Due {
  /** The alias of forge.memberships in the query. */
  plan: string;
  /** The branch's gym day, as SQL. */
  today: string;
  /** The window in days, as SQL. */
  days?: string;
}

/**
 * The plan ends or ended within the window, on either side of today, and is the member's last: somebody who has a newer
 * plan needs no reminder about an older one, also when the two were not linked as a renewal.
 */
export const renewalDueSql = ({
  plan,
  today,
  days = renewalWindowSql(),
}: Due) => `${plan}.status IN ('active','expired')
  AND ${plan}.end_date BETWEEN ${today}-${days} AND ${today}+${days}
  AND ${renewable(plan)}
  AND NOT EXISTS (SELECT 1 FROM forge.memberships lp WHERE lp.branch_id=${plan}.branch_id AND lp.member_id=${plan}.member_id
    AND lp.status IN ('active','expired') AND lp.cancel_effective_date IS NULL
    AND (lp.end_date>${plan}.end_date OR (lp.end_date=${plan}.end_date AND lp.id<${plan}.id)))`;

/** The plan is due and still runs, today included. What the auto-renew run renews, if it is switched on for the plan. */
export const endingSoonSql = (due: Due) =>
  `${due.plan}.status='active' AND ${due.plan}.end_date>=${due.today} AND ${renewalDueSql(due)}`;
