// The access rules, for every operation and every role: what FORGE_PERMISSIONS=off must still do, and exactly what
// changes when the roles of the organization decide.
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import baseline from "../../../../../packages/api-contract/access-baseline.json";
import catalogue from "../../../../../packages/api-contract/permissions.json";
import { mayCall, permissionFor } from "@/server/api/permission";
import { routes } from "@/server/api/registry";
import type { Role, Session } from "@/server/domain/access";
import { accessFields, can, type RoleGrant } from "@/server/domain/permissions";
import {
  effectivePermissions,
  grantsOf,
  parsePermissionMode,
  permissionsOf,
  type AccessRole,
  type Permission,
} from "@/shared/lib/permissions";

const oldRoles: Role[] = ["owner", "manager", "reception", "trainer", "member"];
const frozen = baseline.operations as Record<string, string>;
const recorded = routes.filter((route) => frozen[`${route.method} ${route.path}`] !== undefined);

function session(role: Role, assignments: RoleGrant[] | null, setting: string): Session {
  const stored = assignments && { organizationId: "org_1", organizationName: "Gym", assignments };
  return accessFields(role, stored, parsePermissionMode(setting)) as Session;
}
const grant = (role: AccessRole, changes: RoleGrant["changes"] = {}): RoleGrant => ({
  role,
  branchId: role === "org_head" ? null : "br_1",
  changes,
});
/** The operations a session may call, of those with a role group. */
const allowed = (s: Session) =>
  recorded.filter((r) => typeof r.access !== "string" && mayCall(s, r)).map((r) => `${r.method} ${r.path}`);

afterEach(() => vi.unstubAllEnvs());

describe("access before organizations", () => {
  it("knows every operation there was", () => {
    const now = new Set(routes.map((route) => `${route.method} ${route.path}`));
    // The media operations are served by .NET only.
    expect(Object.keys(frozen).filter((op) => !now.has(op) && !op.includes("/media/"))).toEqual([]);
  });

  it.each(["off", "compare", "", "nonsense"])("is unchanged with FORGE_PERMISSIONS=%s", (setting) => {
    const wrong: string[] = [];
    for (const role of oldRoles)
      for (const route of recorded) {
        const before = frozen[`${route.method} ${route.path}`]!;
        const expected = ["public", "session", "api-key"].includes(before) || before.split(" ").includes(role);
        // The assignments say something else on purpose: they must not matter yet.
        if (mayCall(session(role, [grant("member")], setting), route) !== expected)
          wrong.push(`${role} ${route.method} ${route.path}`);
      }
    expect(wrong).toEqual([]);
  });

  it("refuses an operation that is missing from the catalogue", () => {
    const forgotten = { method: "GET" as const, path: "/forgotten", access: ["owner"] as const };
    expect(mayCall(session("owner", null, "off"), forgotten)).toBe(false);
  });

  it("gives every operation with a role group a permission", () => {
    expect(routes.filter((r) => typeof r.access !== "string" && !permissionFor(r)).map((r) => r.path)).toEqual([]);
  });
});

/** Old and new, side by side. Every line here is explained in docs/architecture/organizations-and-roles.md. */
describe("access by role once assignments decide", () => {
  const difference = (role: Role, access: AccessRole) => {
    const before = allowed(session(role, null, "off"));
    const after = allowed(session(role, [grant(access)], "all"));
    return { gains: after.filter((op) => !before.includes(op)), loses: before.filter((op) => !after.includes(op)) };
  };
  const mfa = ["POST /auth/mfa/setup", "POST /auth/mfa/verify"];

  it("changes nothing for an Organization Head, an Owner and a Manager", () => {
    expect(difference("owner", "org_head")).toEqual({ gains: [], loses: [] });
    expect(difference("owner", "owner")).toEqual({ gains: [], loses: [] });
    expect(difference("manager", "manager")).toEqual({ gains: [], loses: [] });
  });

  it.each(["reception", "trainer", "member"] as const)(
    "lets a %s protect their own account, and nothing else",
    (role) => {
      expect(difference(role, role)).toEqual({ gains: expect.arrayContaining(mfa), loses: [] });
      expect(difference(role, role).gains).toHaveLength(mfa.length);
    },
  );

  it("only an Organization Head may assign Owners and Organization Heads", () => {
    for (const permission of ["roles.assign_owner", "roles.assign_org_head"] as const)
      expect(catalogue.permissions.find((p) => p.key === permission)).toMatchObject({
        full: ["org_head"],
        on: [],
        off: [],
      });
  });
});

describe("one permission changed for one person", () => {
  it("works only where the catalogue lets it", () => {
    expect(permissionsOf(grant("manager"))).not.toContain("payments.refund");
    expect(permissionsOf(grant("manager", { "payments.refund": true }))).toContain("payments.refund");
    expect(permissionsOf(grant("owner", { "settings.manage": false }))).not.toContain("settings.manage");
    // Not adjustable: outside the role, or a fixed part of it.
    expect(permissionsOf(grant("reception", { "payments.refund": true }))).not.toContain("payments.refund");
    expect(permissionsOf(grant("owner", { "accounts.read": false }))).toContain("accounts.read");
    expect(permissionsOf(grant("owner", { "roles.assign_owner": true }))).not.toContain("roles.assign_owner");
  });

  it("adds up the roles of one person, in this branch only", () => {
    const both = session("reception", [grant("reception"), grant("trainer")], "all");
    expect(can(both, "health.record") && can(both, "payments.collect")).toBe(true);
    expect(both.role).toBe("reception");
    expect([...both.everywhere!]).toEqual([]);
    expect(can(session("owner", [], "all"), "members.read")).toBe(false);
  });

  it("moves one area at a time", () => {
    const mode = parsePermissionMode("payments, reports");
    const permissions = effectivePermissions(mode, "manager", [grant("manager", { "payments.refund": true })]);
    expect(permissions.has("payments.refund")).toBe(true);
    // Still decided by the old role.
    expect(effectivePermissions(mode, "manager", [grant("member")]).has("members.read")).toBe(true);
    expect(effectivePermissions(mode, "manager", [grant("member")]).has("payments.read")).toBe(false);
  });

  it("only reports a difference while comparing", () => {
    const s = session("manager", [grant("reception")], "compare");
    expect(can(s, "expenses.manage")).toBe(true);
    expect(s.differences!.has("expenses.manage")).toBe(true);
    expect(s.differences!.has("members.read")).toBe(false);
  });
});

describe("one catalogue", () => {
  const seed = readFileSync(
    path.resolve(import.meta.dirname, "../../../../../infra/supabase/migrations/20261229090000_organizations.sql"),
    "utf8",
  );

  it("is what the database was given", () => {
    const rows = [...seed.matchAll(/^\s+\('(\w+)','([\w.]+)',(true|false),(true|false)\)/gm)];
    const inDatabase = rows.map(([, role, key, granted, adjustable]) => `${role} ${key} ${granted} ${adjustable}`);
    const inCode = catalogue.roles.flatMap(({ key }) =>
      [...grantsOf(key as AccessRole)].map(
        ([permission, given]) => `${key} ${permission} ${given !== "off"} ${given !== "full"}`,
      ),
    );
    expect(inDatabase.sort()).toEqual(inCode.sort());
  });

  it("names each permission once and never gives a role more than a stronger one without a reason", () => {
    const keys = catalogue.permissions.map((p) => p.key);
    expect(new Set(keys).size).toBe(keys.length);
    // The portal belongs to trainers and members themselves; everything else an Organization Head can do.
    const missing = keys.filter((key) => !grantsOf("org_head").has(key as Permission));
    expect(missing.sort()).toEqual(["health.own", "health.record", "portal.use"]);
  });
});
