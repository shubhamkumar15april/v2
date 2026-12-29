import { forbidden } from "./problem";
import type { Role, Session } from "./access";
import {
  accessRole,
  effectivePermissions,
  parsePermissionMode,
  permissionsBefore,
  permissionsOf,
  strongestRole,
  type AccessRole,
  type Permission,
  type PermissionMode,
  type RoleGrant,
} from "@/shared/lib/permissions";

export type { AccessRole, Permission, RoleGrant };

let parsed: { value: string | undefined; mode: PermissionMode } | null = null;

/** FORGE_PERMISSIONS, read on every use so that a restart is all a rollback needs. */
export function permissionMode(): PermissionMode {
  const value = process.env.FORGE_PERMISSIONS;
  if (!parsed || parsed.value !== value) parsed = { value, mode: parsePermissionMode(value) };
  return parsed.mode;
}

/** Whether any area is decided by assignments, so they have to be read. */
export const usesAssignments = (mode = permissionMode()) => mode.areas.size > 0 || mode.compare;

/** Roles & Assignments, invitations and account changes follow the new rules once their area is on. */
export const managesAssignments = (mode = permissionMode()) => mode.areas.has("accounts");

/** The roles that run an organization or a branch: the ones its Head can ask two-step sign-in of. */
export const twoStepRoles: ReadonlySet<AccessRole> = new Set(["org_head", "owner", "manager"]);

/** What the database says about a signed-in person's place in the organization of the branch they are in. */
export interface StoredAccess {
  organizationId: string;
  organizationName: string;
  requireTwoStep?: boolean | null;
  /** Only the assignments that count in this branch: its own, and those for the whole organization. */
  assignments: RoleGrant[];
}

type AccessFields = Pick<
  Session,
  "role" | "permissions" | "roles" | "organization" | "everywhere" | "differences" | "twoStepRequired"
>;

/** Turns the stored role and assignments into what the session may do. No assignments read: exactly as before. */
export function accessFields(role: Role, stored: StoredAccess | null, mode = permissionMode()): AccessFields {
  if (!stored || !usesAssignments(mode)) {
    const permissions = new Set(permissionsBefore(role));
    return { role, permissions, roles: [role], everywhere: role === "owner" ? permissions : new Set() };
  }
  const { assignments } = stored;
  const roles = assignments.map((assignment) => assignment.role);
  const permissions = effectivePermissions(mode, role, assignments);
  const strongest = strongestRole(roles);
  // Who somebody is here follows the assignments as soon as these are what decides about accounts.
  const inForce = managesAssignments(mode);
  const fields: AccessFields = {
    // Somebody with different roles in different branches is, in this one, what they are here.
    role: inForce && strongest ? accessRole(strongest).legacy : role,
    permissions,
    roles: inForce ? [...new Set(roles)] : [role],
    organization: { id: stored.organizationId, name: stored.organizationName },
    twoStepRequired: inForce && stored.requireTwoStep === true && roles.some((held) => twoStepRoles.has(held)),
    everywhere: inForce
      ? new Set(
          effectivePermissions(
            mode,
            role,
            assignments.filter((assignment) => assignment.branchId === null),
          ),
        )
      : role === "owner"
        ? permissions
        : new Set(),
  };
  if (mode.compare) {
    const after = new Set(assignments.flatMap(permissionsOf));
    fields.differences = new Set([
      ...[...permissions].filter((permission) => !after.has(permission)),
      ...[...after].filter((permission) => !permissions.has(permission)),
    ]);
  }
  return fields;
}

/** The one question every check asks. A session without a permission list has only its role: what it could do before. */
export function can(session: Pick<Session, "role" | "permissions">, permission: Permission): boolean {
  return (session.permissions ?? permissionsBeforeSet(session.role)).has(permission);
}

export function need(session: Pick<Session, "role" | "permissions">, permission: Permission, detail?: string): void {
  if (!can(session, permission)) forbidden(detail);
}

const before = new Map<Role, ReadonlySet<Permission>>();
function permissionsBeforeSet(role: Role): ReadonlySet<Permission> {
  let set = before.get(role);
  if (!set) before.set(role, (set = new Set(permissionsBefore(role))));
  return set;
}
