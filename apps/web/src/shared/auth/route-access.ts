import type { Permission } from "@/generated/permissions";

/**
 * What each screen needs. The permission is one its main read asks for on the server (tests compare the two), so nobody
 * lands on a page whose data they would be refused; see docs/architecture/role-access.md.
 *
 * This is a convenience only: every API call is still authorised on the server.
 */
/** Path prefix → the permission it needs. The longest matching prefix wins; a path that matches none is open to all. */
export const ROUTE_PERMISSIONS: Readonly<Record<string, Permission>> = {
  "/overview": "desk.view",
  "/portal": "portal.use",
  "/members": "members.read",
  "/members/view": "members.read",
  "/members/new": "members.create",
  "/members/history": "members.read_all",
  "/members/inactive": "members.read_all",
  "/members/import": "members.import_preview",
  "/enroll": "memberships.sell",
  "/attendance": "attendance.read",
  "/attendance/devices": "devices.read",
  "/messages": "messages.send",
  "/classes/new": "classes.manage",
  "/billing": "payments.read",
  "/billing/pay-now": "providers.read",
  "/counter": "cash_desk.manage",
  "/plans": "plans.read",
  "/renewals": "renewals.manage",
  "/leads": "leads.manage",
  "/complaints": "complaints.manage",
  "/inventory": "inventory.read",
  "/trainers": "trainers.read",
  "/trainers/view": "trainers.view",
  "/shifts": "shifts.read",
  "/assets": "assets.read",
  "/workouts": "portal.use",
  "/assessments": "portal.use",
  "/expenses": "expenses.manage",
  "/insights": "reports.read",
  "/reports": "reports.read",
  "/accounts": "accounts.read",
  "/settings/branch": "settings.read",
  "/settings/locations": "settings.read",
  "/settings/team": "accounts.read",
  "/settings/desk": "desk.view",
  "/settings/organization": "organization.read",
  "/settings/roles": "roles.read",
  "/branches": "branches.compare",
  "/audit": "audit.read",
  "/approvals": "alerts.read",
  "/retention": "retention.manage",
  "/admin": "ledger.reconcile",
};

function matchingPrefix(pathname: string): string | null {
  let best: string | null = null;
  for (const prefix of Object.keys(ROUTE_PERMISSIONS)) {
    if ((pathname === prefix || pathname.startsWith(`${prefix}/`)) && (!best || prefix.length > best.length)) {
      best = prefix;
    }
  }
  return best;
}

/** True when somebody who `can` do certain things may open `pathname`. */
export function canAccessRoute(pathname: string, can: (permission: Permission) => boolean): boolean {
  const prefix = matchingPrefix(pathname);
  return !prefix || can(ROUTE_PERMISSIONS[prefix]!);
}
