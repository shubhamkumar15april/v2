import { operationPermissions } from "@/generated/operation-permissions";
import type { Session } from "../domain/access";
import { can, type Permission } from "../domain/permissions";
import type { Route } from "./context";

/** The permission an operation needs (packages/api-contract/permissions.json). */
export function permissionFor(route: Pick<Route, "method" | "path">): Permission | undefined {
  return operationPermissions[`${route.method} ${route.path}`];
}

/**
 * Whether a signed-in caller may use an operation. A route with a role group must be in the catalogue: one that is not
 * is refused to everybody, so a forgotten line cannot open it.
 */
export function mayCall(session: Session, route: Pick<Route, "method" | "path" | "access">): boolean {
  if (typeof route.access === "string") return true;
  const permission = permissionFor(route);
  return permission !== undefined && can(session, permission);
}
