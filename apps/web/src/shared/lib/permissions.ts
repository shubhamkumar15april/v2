import {
  accessRoles,
  permissionAreas,
  permissionCatalogue,
  type AccessRole,
  type Permission,
  type PermissionArea,
} from "@/generated/permissions";

/**
 * What roles and assignments add up to. The one place that turns the catalogue (packages/api-contract/permissions.json)
 * into an answer for TypeScript; `Forge.SharedKernel/Access/PermissionCatalogue.cs` is the same for C#.
 */
export type { AccessRole, Permission, PermissionArea };
export type Grant = "full" | "on" | "off";

/** One role of one person: in one branch, or in the whole organization (no branch). */
export interface RoleGrant {
  role: AccessRole;
  branchId: string | null;
  /** Permissions switched on (true) or off (false) for this assignment only. */
  changes: Readonly<Partial<Record<Permission, boolean>>>;
}

const has = (roles: readonly string[], role: string) => roles.includes(role);

const grants = new Map<AccessRole, Map<Permission, Grant>>(
  accessRoles.map(({ key }) => [
    key,
    new Map(
      permissionCatalogue.flatMap((p): [Permission, Grant][] => {
        if (has(p.full, key)) return [[p.key, "full"]];
        if (has(p.on, key)) return [[p.key, "on"]];
        return has(p.off, key) ? [[p.key, "off"]] : [];
      }),
    ),
  ]),
);
const areaOf = new Map<string, PermissionArea>(permissionCatalogue.map((p) => [p.key, p.area]));
const roleOf = new Map<string, (typeof accessRoles)[number]>(accessRoles.map((role) => [role.key, role]));

export const isPermission = (value: string): value is Permission => areaOf.has(value);
export const isAccessRole = (value: string): value is AccessRole => roleOf.has(value);
export const accessRole = (key: AccessRole) => roleOf.get(key)!;
export const rankOf = (key: AccessRole): number => roleOf.get(key)?.rank ?? 0;
export const grantsOf = (role: AccessRole): ReadonlyMap<Permission, Grant> => grants.get(role) ?? new Map();

/** What one assignment allows. A change counts only where the catalogue lets it, so it can never take a role further. */
export function permissionsOf({ role, changes }: Pick<RoleGrant, "role" | "changes">): Permission[] {
  return [...grantsOf(role)].flatMap(([permission, grant]) => {
    if (grant === "full") return [permission];
    return (changes[permission] ?? grant === "on") ? [permission] : [];
  });
}

/** What a role could do before permissions existed: today's `x-forge-access` groups. */
export function permissionsBefore(role: string): Permission[] {
  return permissionCatalogue.filter((p) => has(p.today, role)).map((p) => p.key);
}

/** The strongest of several roles, or null when there are none. */
export function strongestRole(roles: readonly AccessRole[]): AccessRole | null {
  return roles.reduce<AccessRole | null>((best, role) => (best && rankOf(best) >= rankOf(role) ? best : role), null);
}

/** Which areas use the permissions: every one, none, or only the named ones; `compare` changes nothing and logs. */
export interface PermissionMode {
  areas: ReadonlySet<PermissionArea>;
  compare: boolean;
}

/** Reads FORGE_PERMISSIONS: `off` (the default), `compare`, `all`, or areas such as `payments,reports`. */
export function parsePermissionMode(value: string | undefined): PermissionMode {
  const words = (value ?? "")
    .toLowerCase()
    .split(",")
    .map((word) => word.trim());
  if (words.includes("all")) return { areas: new Set(permissionAreas.map((area) => area.key)), compare: false };
  const areas = permissionAreas.map((area) => area.key).filter((area) => words.includes(area));
  return { areas: new Set(areas), compare: words.includes("compare") };
}

/** The permissions in force: from the assignments where the area is switched on, as before everywhere else. */
export function effectivePermissions(
  mode: PermissionMode,
  roleBefore: string,
  assignments: readonly RoleGrant[] | null,
): Set<Permission> {
  const before = permissionsBefore(roleBefore);
  if (!assignments) return new Set(before);
  const granted = assignments.flatMap(permissionsOf);
  return new Set([
    ...before.filter((permission) => !mode.areas.has(areaOf.get(permission)!)),
    ...granted.filter((permission) => mode.areas.has(areaOf.get(permission)!)),
  ]);
}
