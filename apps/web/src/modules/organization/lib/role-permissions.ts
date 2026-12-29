import { permissionAreas, permissionCatalogue, type AccessRole, type Permission } from "@/generated/permissions";
import { grantsOf } from "@/shared/lib/permissions";

export interface PermissionChoice {
  key: Permission;
  name: string;
  /** What the role starts with. */
  starts: boolean;
}

/** The permissions of a role that can be switched for one person, by area. What a role always has is not a choice. */
export function permissionChoices(role: AccessRole): { area: string; choices: PermissionChoice[] }[] {
  const grants = grantsOf(role);
  return permissionAreas.flatMap(({ key: area, name }) => {
    const choices = permissionCatalogue.flatMap((permission) => {
      const grant = permission.area === area ? grants.get(permission.key) : undefined;
      return grant === "on" || grant === "off"
        ? [{ key: permission.key, name: permission.name, starts: grant === "on" }]
        : [];
    });
    return choices.length ? [{ area: name, choices }] : [];
  });
}

/** What to send: only what differs from now, and `null` where the person goes back to what the role starts with. */
export function permissionChanges(
  role: AccessRole,
  now: Readonly<Record<string, boolean>>,
  wanted: ReadonlySet<Permission>,
): Partial<Record<Permission, boolean | null>> {
  const changes: Partial<Record<Permission, boolean | null>> = {};
  for (const { key, starts } of permissionChoices(role).flatMap((group) => group.choices)) {
    const on = wanted.has(key);
    if (on !== (now[key] ?? starts)) changes[key] = on === starts ? null : on;
  }
  return changes;
}

/** "2 permissions added, 1 removed", or null when the role is as it starts. */
export function changeSummary(role: AccessRole, now: Readonly<Record<string, boolean>>): string | null {
  const changed = permissionChoices(role)
    .flatMap((group) => group.choices)
    .filter(({ key, starts }) => now[key] !== undefined && now[key] !== starts);
  const added = changed.filter(({ starts }) => !starts).length;
  const removed = changed.length - added;
  const count = (n: number, what: string) => `${n} ${n === 1 ? "permission" : "permissions"} ${what}`;
  if (!changed.length) return null;
  if (!removed) return count(added, "added");
  return added ? `${count(added, "added")}, ${removed} removed` : count(removed, "removed");
}
