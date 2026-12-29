// The access status of the members in a list, as SQL over `forge.members m`. $1 is the branch and $3 its gym day.
// The rule is that of forge.member_access_status(), plus `inactive` for a member marked as having left (WF-04).
// It is written out so PostgreSQL can filter with an index per member; called as a function, it had to work the status
// out for every member of the branch first. tests/database/member-status.test.ts compares the two.

import { graceDaysSql } from "../services/member-records";

const membership = (condition: string) =>
  `EXISTS (SELECT 1 FROM forge.memberships s WHERE s.branch_id=$1 AND s.member_id=m.id${condition})`;

const running = membership(` AND s.status='active' AND s.start_date<=$3::date
  AND s.end_date+${graceDaysSql}>=$3::date`);
const frozen = membership(" AND s.status='frozen'");
const upcoming = membership(" AND s.status='scheduled' AND s.start_date>$3::date");
const any = membership("");

/** The status of one member; the first match wins. */
export const memberStatusSql = `CASE WHEN m.status='inactive' THEN 'inactive' WHEN ${running} THEN 'active'
  WHEN ${frozen} THEN 'frozen' WHEN ${upcoming} THEN 'scheduled' WHEN ${any} THEN 'expired' ELSE 'none' END`;

/**
 * The same status for every member of branch $1 on day $2, in one pass over its memberships: for figures and reports about
 * the whole branch, where asking per member took a second for 5,000 members. Columns: id, status.
 */
export const branchMemberStatusSql = `SELECT m.id,CASE
    WHEN m.status='inactive' THEN 'inactive'
    WHEN bool_or(s.status='active' AND s.start_date<=$2::date AND s.end_date+grace.days>=$2::date) THEN 'active'
    WHEN bool_or(s.status='frozen') THEN 'frozen'
    WHEN bool_or(s.status='scheduled' AND s.start_date>$2::date) THEN 'scheduled'
    WHEN count(s.id)>0 THEN 'expired'
    ELSE 'none' END AS status
  FROM forge.members m
  CROSS JOIN (SELECT ${graceDaysSql} AS days) grace
  LEFT JOIN forge.memberships s ON s.branch_id=m.branch_id AND s.member_id=m.id
  WHERE m.branch_id=$1 AND m.status<>'anonymized' GROUP BY m.id`;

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
