// The access status of the members in a list, as SQL over `forge.members m`. $1 is the branch and $3 its gym day.
// The rule is that of forge.member_access_status(), plus `inactive` for a member marked as having left (WF-04).
// It is written out so PostgreSQL can filter with an index per member; called as a function, it had to work the status
// out for every member of the branch first. tests/database/member-status.test.ts compares the two.

const membership = (condition: string) =>
  `EXISTS (SELECT 1 FROM forge.memberships s WHERE s.branch_id=$1 AND s.member_id=m.id${condition})`;

const running = membership(` AND s.status='active' AND s.start_date<=$3::date
  AND s.end_date+greatest(coalesce((SELECT (st.value->>'graceDays')::int FROM forge.settings st
    WHERE st.branch_id=$1 AND st.key='policies'),0),0)>=$3::date`);
const frozen = membership(" AND s.status='frozen'");
const upcoming = membership(" AND s.status='scheduled' AND s.start_date>$3::date");
const any = membership("");

/** The status of one member; the first match wins. */
export const memberStatusSql = `CASE WHEN m.status='inactive' THEN 'inactive' WHEN ${running} THEN 'active'
  WHEN ${frozen} THEN 'frozen' WHEN ${upcoming} THEN 'scheduled' WHEN ${any} THEN 'expired' ELSE 'none' END`;

const here = "m.status<>'inactive'";

/**
 * The condition of each value of `GET /members?status=`. `not_active` is every member without a running or upcoming
 * plan: expired, frozen, none and inactive.
 */
export const memberStatusFilterSql = {
  active: `${here} AND ${running}`,
  frozen: `${here} AND NOT ${running} AND ${frozen}`,
  scheduled: `${here} AND NOT ${running} AND NOT ${frozen} AND ${upcoming}`,
  expired: `${here} AND NOT ${running} AND NOT ${frozen} AND NOT ${upcoming} AND ${any}`,
  none: `${here} AND NOT ${any}`,
  inactive: "m.status='inactive'",
  not_active: `(m.status='inactive' OR (NOT ${running} AND (${frozen} OR NOT ${upcoming})))`,
} as const;

export type MemberStatusFilter = keyof typeof memberStatusFilterSql;
export const memberStatusFilters = Object.keys(memberStatusFilterSql) as MemberStatusFilter[];
