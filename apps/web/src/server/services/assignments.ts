import type { Context } from "../api/context";
import { conflict } from "../domain/problem";
import { managesAssignments } from "../domain/permissions";
import type { Role } from "../domain/access";
import { accessRole, rankOf, type AccessRole, type RoleGrant } from "@/shared/lib/permissions";
import { id } from "../platform/crypto";
import { acrossOrganizations } from "../platform/data-scope";
import { insert } from "../platform/postgres";
import { tableReady } from "./table-ready";

/** The organization of everything from before organizations, and of a new installation's first branch. */
export const mainOrganization = "org_main";

/** Whether the database has the organization tables. Without them everything works as it did before. */
export const assignmentsReady = (context: Pick<Context, "db">) => tableReady(context, "forge.role_assignments");

/**
 * A role given until a day stops counting at that moment; the five-minute job ends it for good. Read through the row, so
 * that a database without the column still answers.
 */
export const notExpiredSql =
  "((to_jsonb(ra)->>'expires_at') IS NULL OR (to_jsonb(ra)->>'expires_at')::timestamptz>now())";

/**
 * What the person `user` holds in the organization of branch `branch`, as StoredAccess: the assignments for that
 * branch and for the whole organization. Read with every request, so a change counts from the next one on.
 */
export const storedAccessSql = (user: string, branch: string) => `(
  SELECT json_build_object('organizationId',o.id,'organizationName',o.name,
    'requireTwoStep',(to_jsonb(o)->>'require_two_step')::boolean,'assignments',coalesce((
    SELECT json_agg(json_build_object('role',ra.role_key,'branchId',ra.branch_id,'changes',coalesce((
      SELECT json_object_agg(ap.permission_key,ap.allowed) FROM forge.assignment_permissions ap
      WHERE ap.assignment_id=ra.id),'{}'::json)))
    FROM forge.role_assignments ra
    JOIN forge.organization_memberships om ON om.organization_id=ra.organization_id AND om.user_id=ra.user_id
    WHERE ra.user_id=${user} AND ra.organization_id=o.id AND ra.revoked_at IS NULL AND om.status='active'
      AND ${notExpiredSql} AND (ra.branch_id IS NULL OR ra.branch_id=${branch})),'[]'::json))
  FROM forge.organizations o JOIN forge.branches ob ON ob.organization_id=o.id WHERE ob.id=${branch})`;

export interface LiveAssignment extends RoleGrant {
  id: string;
  version: number;
}

/** Everything a person holds in one organization now, strongest first. */
export async function liveAssignments(
  context: Pick<Context, "db">,
  organizationId: string,
  userId: string,
  lock = false,
): Promise<LiveAssignment[]> {
  const rows = await context.db.rows<LiveAssignment>(
    `SELECT ra.id,ra.role_key AS role,ra.branch_id AS "branchId",ra.version,coalesce((
       SELECT json_object_agg(ap.permission_key,ap.allowed) FROM forge.assignment_permissions ap
       WHERE ap.assignment_id=ra.id),'{}'::json) AS changes
     FROM forge.role_assignments ra
     WHERE ra.organization_id=$1 AND ra.user_id=$2 AND ra.revoked_at IS NULL AND ${notExpiredSql}
     ORDER BY ra.created_at,ra.id ${lock ? "FOR UPDATE OF ra" : ""}`,
    [organizationId, userId],
  );
  return rows.sort((a, b) => rankOf(b.role) - rankOf(a.role));
}

export async function joinOrganization(context: Pick<Context, "db">, organizationId: string, userId: string) {
  await context.db.rows(
    `INSERT INTO forge.organization_memberships (organization_id,user_id) VALUES ($1,$2)
     ON CONFLICT (organization_id,user_id) DO UPDATE SET status='active'`,
    [organizationId, userId],
  );
}

export async function addAssignment(
  context: Pick<Context, "db">,
  assignment: {
    organizationId: string;
    userId: string;
    role: AccessRole;
    branchId: string | null;
    by: string | null;
    /** Their last day, in the time zone of the branch it is given from. */
    until?: { lastDay: string; timeZone: string } | null;
  },
): Promise<string> {
  const assignmentId = id("ras");
  await insert(context.db, "role_assignments", {
    id: assignmentId,
    organization_id: assignment.organizationId,
    user_id: assignment.userId,
    role_key: assignment.role,
    branch_id: assignment.branchId,
    created_by: assignment.by,
  });
  if (assignment.until) await limitAssignment(context, assignmentId, assignment.until);
  return assignmentId;
}

/** The role ends when its last day does; null keeps it until somebody ends it. */
export async function limitAssignment(
  context: Pick<Context, "db">,
  assignmentId: string,
  until: { lastDay: string; timeZone: string } | null,
) {
  await context.db.rows(
    "UPDATE forge.role_assignments SET expires_at=($2::date+1)::timestamp AT TIME ZONE $3::text WHERE id=$1",
    [assignmentId, until?.lastDay ?? null, until?.timeZone ?? "UTC"],
  );
}

/** After somebody's role ended: with the last one gone they have left the organization, and with no branch left, Forge. */
export async function leaveWhenDone(
  context: Pick<Context, "db" | "session">,
  organizationId: string,
  userId: string,
): Promise<void> {
  await accountLikeAssignments(context, userId);
  await context.db.rows(
    `UPDATE forge.organization_memberships om SET status='ended' WHERE om.organization_id=$1 AND om.user_id=$2
       AND NOT EXISTS (SELECT 1 FROM forge.role_assignments ra WHERE ra.organization_id=om.organization_id
         AND ra.user_id=om.user_id AND ra.revoked_at IS NULL)`,
    [organizationId, userId],
  );
  // Somebody who still works in another organization stays signed in there.
  await acrossOrganizations(context, () =>
    context.db.rows(
      `UPDATE forge.sessions s SET revoked_at=now(),revoke_reason='access_ended' WHERE s.user_id=$1 AND s.revoked_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM forge.user_branches ub WHERE ub.user_id=s.user_id)`,
      [userId],
    ),
  );
}

export async function endAssignments(context: Pick<Context, "db">, ids: readonly string[], by: string | null) {
  if (ids.length === 0) return;
  await context.db.rows(
    `UPDATE forge.role_assignments SET revoked_at=now(),revoked_by=$2,version=version+1
     WHERE id=ANY($1::text[]) AND revoked_at IS NULL`,
    [ids, by],
  );
}

/** A role somebody got or lost. */
export interface RoleChange {
  action: "role.assigned" | "role.revoked";
  role: AccessRole;
  branchId: string | null;
}

/**
 * Accounts, the older screens, still write one role and a list of branches. This gives the person the same thing as
 * assignments, inside the caller's transaction: what is already there stays (with its changed permissions), the rest
 * ends. An Organization Head stays one while their role is Owner. The answer is what changed.
 */
export async function assignLikeAccount(
  context: Pick<Context, "db">,
  account: { organizationId: string; userId: string; role: Role; branchIds: readonly string[]; by: string | null },
): Promise<RoleChange[]> {
  if (!(await assignmentsReady(context))) return [];
  const { organizationId, userId, role, by } = account;
  await joinOrganization(context, organizationId, userId);
  const current = await liveAssignments(context, organizationId, userId, true);
  if (managesAssignments() && new Set(current.map((have) => accessRole(have.role).legacy)).size > 1)
    conflict("This person has different roles in different branches. Change them in Roles & Assignments.");
  const wanted: { role: AccessRole; branchId: string | null }[] =
    // Without assignments in force an Owner's role is always for every branch.
    role === "owner" && !managesAssignments()
      ? [{ role: "owner", branchId: null }]
      : account.branchIds.map((branchId) => ({ role, branchId }));
  const matches = (have: LiveAssignment, want: { role: AccessRole; branchId: string | null }) =>
    accessRole(have.role).legacy === accessRole(want.role).legacy &&
    (have.branchId === want.branchId || have.branchId === null);
  const ended = current.filter((have) => !wanted.some((want) => matches(have, want)));
  const added = wanted.filter((want) => !current.some((have) => matches(have, want)));
  await endAssignments(
    context,
    ended.map((have) => have.id),
    by,
  );
  for (const want of added) await addAssignment(context, { ...want, organizationId, userId, by });
  return [
    ...ended.map(({ role, branchId }) => ({ action: "role.revoked" as const, role, branchId })),
    ...added.map((want) => ({ action: "role.assigned" as const, ...want })),
  ];
}

/**
 * The other way round, after an assignment changed: the branches an account may open, and its one role. The role is the
 * weakest the person holds anywhere, so that switching FORGE_PERMISSIONS off never gives anybody more than they were
 * given.
 */
export async function accountLikeAssignments(context: Pick<Context, "db" | "session">, userId: string): Promise<void> {
  await context.db.rows(
    `DELETE FROM forge.user_branches ub WHERE ub.user_id=$1 AND NOT EXISTS (
       SELECT 1 FROM forge.role_assignments ra JOIN forge.branches b ON b.organization_id=ra.organization_id
       WHERE ra.user_id=$1 AND ra.revoked_at IS NULL AND b.id=ub.branch_id
         AND (ra.branch_id IS NULL OR ra.branch_id=b.id))`,
    [userId],
  );
  await context.db.rows(
    `INSERT INTO forge.user_branches (user_id,branch_id)
     SELECT DISTINCT $1::text,b.id FROM forge.role_assignments ra JOIN forge.branches b ON b.organization_id=ra.organization_id
     WHERE ra.user_id=$1 AND ra.revoked_at IS NULL AND (ra.branch_id IS NULL OR ra.branch_id=b.id)
     ON CONFLICT DO NOTHING`,
    [userId],
  );
  const held = await acrossOrganizations(context, () =>
    context.db.rows<{ role: AccessRole }>(
      "SELECT DISTINCT role_key AS role FROM forge.role_assignments WHERE user_id=$1 AND revoked_at IS NULL",
      [userId],
    ),
  );
  if (held.length === 0) return;
  const weakest = held.reduce((low, { role }) => (rankOf(role) < rankOf(low) ? role : low), held[0]!.role);
  await context.db.rows("UPDATE forge.users SET role=$2,version=version+1 WHERE id=$1 AND role<>$2", [
    userId,
    accessRole(weakest).legacy,
  ]);
}
