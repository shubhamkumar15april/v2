import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { routes } from "@/server/api/registry";
import { operationPermissions } from "@/generated/operation-permissions";
import { accessRoles, type Permission } from "@/generated/permissions";
import { ROUTE_PERMISSIONS } from "@/shared/auth/route-access";
import { permissionsBefore, permissionsOf } from "@/shared/lib/permissions";

/**
 * Architecture review P-3: the permission a screen asks for (shared/auth/route-access.ts) and the ones its operations
 * need (permissions.json) are chosen separately. This keeps them in step: whoever a screen admits must be allowed to
 * call the operations the screen needs to load or do its job. A screen added to ROUTE_PERMISSIONS must be added here.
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
  "/settings/organization": ["GET /organization"],
  "/approvals": ["GET /approvals", "POST /approvals/{id}/decision"],
  "/settings/roles": ["GET /organization", "GET /role-assignments", "GET /invitations"],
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

/** The permission an operation needs; null when it is open to every signed-in person. */
function needs(operation: string): Permission | null {
  const [method, path] = operation.split(" ");
  if (!routes.some((r) => r.method === method && r.path === path)) throw new Error(`No BFF route ${operation}`);
  return operationPermissions[operation] ?? null;
}

const today = ["owner", "manager", "reception", "trainer", "member"].map(
  (role) => [`${role} today`, new Set(permissionsBefore(role))] as const,
);
const assigned = accessRoles.map(
  (role) => [`assigned ${role.key}`, new Set(permissionsOf({ role: role.key, changes: {} }))] as const,
);

describe("client screen access matches server access (P-3)", () => {
  it("lists the operations of every restricted screen", () => {
    expect(Object.keys(SCREEN_OPERATIONS).sort()).toEqual(Object.keys(ROUTE_PERMISSIONS).sort());
  });

  it("never admits a role to a screen whose data the server refuses that role", () => {
    const refused: string[] = [];
    for (const [screen, operations] of Object.entries(SCREEN_OPERATIONS)) {
      for (const operation of operations) {
        const needed = needs(operation);
        for (const [who, held] of [...today, ...assigned]) {
          if (needed && held.has(ROUTE_PERMISSIONS[screen]!) && !held.has(needed)) {
            refused.push(`${who} may open ${screen} but not ${operation}`);
          }
        }
      }
    }
    expect(refused).toEqual([]);
  });
});
