/**
 * Which roles may open each screen. Mirrors the server's access groups (server/domain/access.ts) and the spec's
 * role matrix (docs/product/spec.md §9.1); see docs/architecture/role-access.md.
 *
 * This is a convenience only: it keeps people from landing on a page whose data the server will refuse them. Every
 * API call is still authorised on the server by role and branch.
 */
export type AppRole = "owner" | "manager" | "reception" | "trainer" | "member";

const owners: readonly AppRole[] = ["owner"];
const management: readonly AppRole[] = ["owner", "manager"];
const desk: readonly AppRole[] = ["owner", "manager", "reception"];
const staff: readonly AppRole[] = ["owner", "manager", "reception", "trainer"];
const maintenance: readonly AppRole[] = ["owner", "manager", "trainer"];
const selfService: readonly AppRole[] = ["trainer", "member"];

/** Path prefix → allowed roles. The longest matching prefix wins; a path that matches none is open to every role. */
export const ROUTE_ROLES: Readonly<Record<string, readonly AppRole[]>> = {
  "/overview": desk,
  "/portal": selfService,
  "/members": staff,
  "/members/view": staff,
  "/members/new": desk,
  "/members/history": desk,
  "/members/inactive": desk,
  "/members/import": management,
  "/enroll": desk,
  "/attendance": desk,
  "/attendance/devices": management,
  "/messages": management,
  "/classes/new": desk,
  "/billing": desk,
  "/billing/pay-now": management,
  "/counter": desk,
  "/plans": desk,
  "/renewals": desk,
  "/leads": desk,
  "/complaints": desk,
  "/inventory": desk,
  "/trainers": desk,
  "/trainers/view": staff,
  "/shifts": staff,
  "/assets": maintenance,
  "/workouts": selfService,
  "/assessments": selfService,
  "/expenses": management,
  "/insights": management,
  "/reports": management,
  "/accounts": management,
  "/settings/branch": management,
  "/settings/locations": management,
  "/settings/team": management,
  "/settings/desk": desk,
  "/branches": owners,
  "/audit": owners,
  "/retention": owners,
  "/admin": owners,
};

function matchingPrefix(pathname: string): string | null {
  let best: string | null = null;
  for (const prefix of Object.keys(ROUTE_ROLES)) {
    if ((pathname === prefix || pathname.startsWith(`${prefix}/`)) && (!best || prefix.length > best.length)) {
      best = prefix;
    }
  }
  return best;
}

/** True when `role` may open `pathname`. Unknown roles are refused on restricted paths. */
export function canAccessRoute(pathname: string, role: string | null | undefined): boolean {
  const prefix = matchingPrefix(pathname);
  if (!prefix) return true;
  return role != null && (ROUTE_ROLES[prefix] as readonly string[]).includes(role);
}

/** The role groups above, for screens and menus that narrow a route further (for example a desk-only tab). */
export const ROLE_GROUPS = { owners, management, desk, staff, maintenance, selfService } as const;
