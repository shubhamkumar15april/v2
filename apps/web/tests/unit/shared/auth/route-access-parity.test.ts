import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { routes } from "@/server/api/registry";
import * as serverAccess from "@/server/domain/access";
import { ROLE_GROUPS, ROUTE_ROLES, type AppRole } from "@/shared/auth/route-access";

/**
 * Architecture review P-3: the screens a role may open (shared/auth/route-access.ts) and what the API lets that role
 * do (server/domain/access.ts and each route's `access`; ForgeAccess in .NET) are separate lists. This keeps them in
 * step: every role a screen admits must be allowed to call the operations the screen needs to load or do its job.
 * A screen added to ROUTE_ROLES must be added here too.
 */
const SCREEN_OPERATIONS: Record<string, readonly string[]> = {
  "/overview": ["GET /overview"],
  "/portal": ["GET /portal"],
  "/members": ["GET /members"],
  "/members/view": ["GET /members/{id}"],
  "/members/new": ["POST /members"],
  "/members/history": ["GET /members/{id}/history"],
  "/members/inactive": ["GET /members/inactive"],
  // Applying an import is owner-only on purpose; the screen tells a manager to ask the owner.
  "/members/import": ["POST /imports/members/preview"],
  "/enroll": ["GET /plans", "POST /enrollments"],
  "/attendance": ["GET /attendance"],
  "/attendance/devices": ["GET /integrations/biometrics", "GET /integrations/biometrics/mappings"],
  "/messages": ["GET /integrations/providers", "POST /integrations/reminders/dispatch"],
  "/classes/new": ["GET /trainers", "POST /classes"],
  // The Media module exists only in .NET (GET /media/library), so there is no BFF operation to name.
  "/billing": ["GET /invoices", "GET /payments"],
  "/billing/pay-now": ["GET /integrations/providers"],
  "/counter": ["GET /inventory", "GET /cash-desk"],
  "/plans": ["GET /plans"],
  "/renewals": ["GET /renewals"],
  "/leads": ["GET /leads"],
  "/complaints": ["GET /complaints"],
  "/inventory": ["GET /inventory"],
  "/trainers": ["GET /trainers"],
  "/trainers/view": ["GET /trainers/{id}"],
  "/shifts": ["GET /shifts"],
  "/assets": ["GET /assets", "GET /maintenance"],
  "/workouts": ["GET /members/{id}/workout-plans"],
  "/assessments": ["GET /members/{id}/assessments"],
  "/expenses": ["GET /expenses"],
  "/insights": ["GET /insights/summary"],
  "/reports": ["GET /reports/{name}"],
  "/accounts": ["GET /users"],
  "/settings/branch": ["GET /settings"],
  "/settings/locations": ["GET /branches"],
  "/settings/team": ["GET /users"],
  "/settings/desk": ["GET /me/preferences"],
  "/branches": [
    "GET /branches",
    "POST /branches",
    "PATCH /branches/{id}",
    "GET /branches/{id}/history",
    "GET /branches/overview",
    "PUT /users/{id}/branches",
  ],
  "/audit": ["GET /audit"],
  "/retention": ["GET /retention/due"],
  "/admin": ["GET /admin/reconciliation-incidents"],
};

function allowed(operation: string): (role: AppRole) => boolean {
  const [method, path] = operation.split(" ");
  const route = routes.find((r) => r.method === method && r.path === path);
  if (!route) throw new Error(`No BFF route ${operation}`);
  if (route.access === "public" || route.access === "session") return () => true;
  const roles = route.access as readonly string[];
  return (role) => roles.includes(role);
}

describe("client screen access matches server access (P-3)", () => {
  it("lists the operations of every restricted screen", () => {
    expect(Object.keys(SCREEN_OPERATIONS).sort()).toEqual(Object.keys(ROUTE_ROLES).sort());
  });

  it("never admits a role to a screen whose data the server refuses that role", () => {
    const refused: string[] = [];
    for (const [screen, operations] of Object.entries(SCREEN_OPERATIONS)) {
      for (const operation of operations) {
        const may = allowed(operation);
        for (const role of ROUTE_ROLES[screen] ?? []) {
          if (!may(role)) refused.push(`${role} may open ${screen} but not ${operation}`);
        }
      }
    }
    expect(refused).toEqual([]);
  });

  it("uses the same role groups as the server", () => {
    expect(ROLE_GROUPS.owners).toEqual(serverAccess.owners);
    expect(ROLE_GROUPS.management).toEqual(serverAccess.management);
    expect(ROLE_GROUPS.desk).toEqual(serverAccess.desk);
    expect(ROLE_GROUPS.staff).toEqual(serverAccess.staff);
  });
});
