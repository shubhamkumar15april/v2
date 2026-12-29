import type { Context } from "../api/context";
import {
  can,
  managesAssignments,
  permissionMode,
  usesAssignments,
  type AccessRole,
  type Permission,
  type StoredAccess,
} from "../domain/permissions";
import type { Role } from "../domain/access";
import { conflict, forbidden } from "../domain/problem";
import { accessRole, effectivePermissions } from "@/shared/lib/permissions";
import { identify } from "../api/context";
import { acrossOrganizations } from "../platform/data-scope";
import { liveAssignments, storedAccessSql } from "./assignments";

/** The permission it takes to give somebody a role, or to manage a person who has it. */
export const assignPermission = (role: AccessRole): Permission => `roles.assign_${role}`;

/**
 * Whether the signed-in person has a permission in a place: a branch, or the whole organization (null). In their own
 * branch the session knows; anywhere else their assignments there decide, never the ones here.
 */
export async function mayAt(context: Context, permission: Permission, branchId: string | null): Promise<boolean> {
  const session = identify(context);
  if (branchId === session.branchId) return can(session, permission);
  if (session.everywhere?.has(permission) ?? (session.role === "owner" && can(session, permission))) return true;
  if (branchId === null || !usesAssignments()) return false;
  const there = await context.db.one<{ access: StoredAccess | null }>(
    `SELECT ${storedAccessSql("$1", "$2")} AS access`,
    [session.userId, branchId],
  );
  return effectivePermissions(permissionMode(), session.role, there?.access?.assignments ?? []).has(permission);
}

/**
 * What a person may do in each place, from one read of their assignments: for lists, where asking `mayAt` for every row
 * would mean a query for every row. Without a person it is the signed-in one.
 */
export async function reachOf(
  context: Context,
  person?: { userId: string; role: Role; organizationId: string },
): Promise<(permission: Permission, branchId: string | null) => boolean> {
  const who = person ?? { ...identify(context), organizationId: identify(context).organization?.id ?? "" };
  const held = await liveAssignments(context, who.organizationId, who.userId);
  const places = new Map<string | null, ReadonlySet<Permission>>();
  return (permission, branchId) => {
    let allowed = places.get(branchId);
    if (!allowed) {
      const here = held.filter((have) => have.branchId === null || have.branchId === branchId);
      places.set(branchId, (allowed = new Set(effectivePermissions(permissionMode(), who.role, here))));
    }
    return allowed.has(permission);
  };
}

/**
 * The branches of the signed-in person's organization where they have a permission: for reads that cross branches.
 * Working in a branch (`user_branches`) says nothing about what a person may see there.
 */
export async function branchesWhere(
  context: Context,
  permission: Permission,
  reach?: Awaited<ReturnType<typeof reachOf>>,
): Promise<string[]> {
  const may = reach ?? (await reachOf(context));
  const branches = await context.db.rows<{ id: string }>("SELECT id FROM forge.branches WHERE organization_id=$1", [
    identify(context).organization?.id ?? "",
  ]);
  return branches.filter((branch) => may(permission, branch.id)).map((branch) => branch.id);
}

export async function needAt(context: Context, permission: Permission, branchId: string | null, detail?: string) {
  if (!(await mayAt(context, permission, branchId))) forbidden(detail);
}

/** Refuses to give a role that is above, or a place that is outside, what the signed-in person may give. */
export async function needAssign(context: Context, role: AccessRole, branchIds: readonly (string | null)[]) {
  for (const branchId of new Set(branchIds)) {
    const place = branchId === null ? "the whole organization" : "that branch";
    await needAt(
      context,
      assignPermission(role),
      branchId,
      `You cannot assign the ${accessRole(role).name} role in ${place}.`,
    );
  }
}

/** Whether somebody has a role in another organization, whose rows the signed-in person's own scope does not show. */
async function belongsElsewhere(context: Context, userId: string, organizationId: string): Promise<boolean> {
  const elsewhere = await acrossOrganizations(context, () =>
    context.db.one(
      "SELECT 1 FROM forge.role_assignments WHERE user_id=$1 AND organization_id<>$2 AND revoked_at IS NULL LIMIT 1",
      [userId, organizationId],
    ),
  );
  return Boolean(elsewhere);
}

/** Refuses to change the account of somebody whose role, in any branch, the signed-in person could not have given. */
export async function needManage(context: Context, userId: string): Promise<void> {
  if (!managesAssignments()) return;
  const session = identify(context);
  const organizationId = session.organization?.id ?? "";
  for (const { role, branchId } of await liveAssignments(context, organizationId, userId))
    await needAt(context, assignPermission(role), branchId, "This person's role is outside what you can manage.");
  if (await belongsElsewhere(context, userId, organizationId))
    forbidden("This account also belongs to another organization. Only its holder can change it.");
}

/** Whether somebody active heads the organization. Nobody does until the first one is named (organization-head.mjs). */
export async function hasHead(context: Pick<Context, "db">, organizationId: string): Promise<boolean> {
  return Boolean(
    await context.db.one(
      `SELECT 1 FROM forge.role_assignments ra JOIN forge.users u ON u.id=ra.user_id
       WHERE ra.organization_id=$1 AND ra.role_key='org_head' AND ra.revoked_at IS NULL AND u.status='active' LIMIT 1`,
      [organizationId],
    ),
  );
}

/** Call it inside the transaction, before `userId` stops being an active Organization Head. */
export async function lastHeadGuard(context: Context, organizationId: string, userId: string): Promise<void> {
  await context.db.rows("SELECT pg_advisory_xact_lock(hashtext('forge-active-owners'))");
  const heads = await context.db.rows<{ user_id: string }>(
    `SELECT ra.user_id FROM forge.role_assignments ra JOIN forge.users u ON u.id=ra.user_id
     WHERE ra.organization_id=$1 AND ra.role_key='org_head' AND ra.revoked_at IS NULL AND u.status='active'`,
    [organizationId],
  );
  if (heads.some((head) => head.user_id === userId) && !heads.some((head) => head.user_id !== userId))
    conflict("The organization must keep an active Organization Head.", "last-organization-head");
}
