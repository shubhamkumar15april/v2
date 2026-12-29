import { describe, expect, it } from "vitest";
import { canAccessRoute as canOpen } from "@/shared/auth/route-access";
import { rolePermissions } from "../../../support/permissions";

const canAccessRoute = (pathname: string, role: string | null) =>
  canOpen(pathname, (permission) => role !== null && rolePermissions(role).includes(permission));

describe("canAccessRoute", () => {
  it("keeps money and admin screens to the roles the server allows", () => {
    expect(canAccessRoute("/expenses", "reception")).toBe(false);
    expect(canAccessRoute("/expenses", "manager")).toBe(true);
    expect(canAccessRoute("/insights", "reception")).toBe(false);
    expect(canAccessRoute("/reports", "trainer")).toBe(false);
    expect(canAccessRoute("/retention", "manager")).toBe(false);
    expect(canAccessRoute("/retention", "owner")).toBe(true);
    expect(canAccessRoute("/admin/reconciliation", "manager")).toBe(false);
    expect(canAccessRoute("/audit", "owner")).toBe(true);
  });

  it("uses the longest matching prefix", () => {
    expect(canAccessRoute("/members", "trainer")).toBe(true);
    expect(canAccessRoute("/members/view", "trainer")).toBe(true);
    expect(canAccessRoute("/members/new", "trainer")).toBe(false);
    expect(canAccessRoute("/members/import", "reception")).toBe(false);
    expect(canAccessRoute("/trainers", "trainer")).toBe(false);
    expect(canAccessRoute("/trainers/view", "trainer")).toBe(true);
    expect(canAccessRoute("/billing/invoices/view", "reception")).toBe(true);
    expect(canAccessRoute("/billing/invoices/view", "member")).toBe(false);
  });

  it("leaves shared screens open and refuses unknown roles on restricted ones", () => {
    expect(canAccessRoute("/classes", "member")).toBe(true);
    expect(canAccessRoute("/announcements", "trainer")).toBe(true);
    expect(canAccessRoute("/settings", "member")).toBe(true);
    expect(canAccessRoute("/settings/branch", "reception")).toBe(false);
    expect(canAccessRoute("/overview", null)).toBe(false);
    expect(canAccessRoute("/overviewx", "member")).toBe(true);
  });

  it("opens the pages of the new roles only with their own permission", () => {
    expect(canAccessRoute("/settings/roles", "owner")).toBe(false);
    expect(canOpen("/settings/roles", (permission) => permission === "roles.read")).toBe(true);
    expect(canOpen("/audit", (permission) => permission === "roles.read")).toBe(false);
  });
});
