import type { Permission } from "@/generated/permissions";
import { permissionsBefore } from "@/shared/lib/permissions";

const byRole = new Map<string, Permission[]>();

/** The permissions a role brings by itself; the same list every time, as a session's own list is. */
export function rolePermissions(role: string): Permission[] {
  if (!byRole.has(role)) byRole.set(role, permissionsBefore(role));
  return byRole.get(role)!;
}

/** What the menus ask of somebody with this role alone. */
export const audienceOf = (role: string) => ({
  can: (permission: Permission) => rolePermissions(role).includes(permission),
});

/**
 * Completes a mocked `session-context`: its user gets the permissions of their role, as GET /auth/session sends them,
 * and both session hooks answer alike.
 */
export function withPermissions<T extends { useSession: () => object }>(mocked: T) {
  const useSession = () => {
    const session = mocked.useSession() as { user?: { role?: string } | null };
    const { user } = session;
    return user?.role ? { ...session, user: { permissions: rolePermissions(user.role), ...user } } : session;
  };
  return { ...mocked, useSession, useOptionalSession: useSession };
}
