import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { routes } from "@/server/api/registry";
import type { Route } from "@/server/api/context";

const route = (method: Route["method"], path: string) => {
  const found = routes.find((r) => r.method === method && r.path === path);
  if (!found) throw new Error(`${method} ${path} missing`);
  return found;
};

const allows = (r: Route, role: string) =>
  r.access === "session" || r.access === "public" || (r.access as readonly string[]).includes(role);

describe("MFA access (SecurityAudit S-04, TD-20)", () => {
  it("lets Owners and Managers have an authenticator while roles are not switched on, and nobody else", () => {
    for (const path of ["/auth/mfa/setup", "/auth/mfa/verify", "/auth/mfa/disable", "/auth/mfa/recovery-codes"]) {
      const r = route("POST", path);
      expect(allows(r, "owner")).toBe(true);
      expect(allows(r, "manager")).toBe(true);
      expect(allows(r, "reception")).toBe(false);
      expect(allows(r, "trainer")).toBe(false);
      expect(allows(r, "member")).toBe(false);
    }
  });

  it("keeps resetting another user's MFA Owner-only", () => {
    const reset = route("POST", "/users/{id}/mfa-reset");
    expect(reset.access).toEqual(["owner"]);
  });

  it("lists whether each account has MFA so Owners can offer a reset", async () => {
    const source = await import("node:fs").then((fs) =>
      fs.readFileSync(new URL("../../../src/server/features/admin.ts", import.meta.url), "utf8"),
    );
    expect(source).toMatch(/u\.mfa_enabled AS "mfaEnabled"/);
  });
});
