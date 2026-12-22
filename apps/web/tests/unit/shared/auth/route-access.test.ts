import { describe, expect, it } from "vitest";
import { canAccessRoute, ROUTE_ROLES } from "@/shared/auth/route-access";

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

  it("names only real roles", () => {
    const roles = new Set(Object.values(ROUTE_ROLES).flat());
    expect([...roles].sort()).toEqual(["manager", "member", "owner", "reception", "trainer"]);
  });
});
