import { describe, expect, it } from "vitest";
import { changesSessionIdentity, pathAfterBranchChange, sessionIdentityChanged } from "@/shared/auth/session-identity";

describe("session identity across tabs (AR-01)", () => {
  const owner = { authenticated: true, branchId: "br_1", user: { id: "usr_1" } };

  it("sees a change of branch or user between two signed-in sessions only", () => {
    expect(sessionIdentityChanged(owner, { ...owner })).toBe(false);
    expect(sessionIdentityChanged(owner, { ...owner, branchId: "br_2" })).toBe(true);
    expect(sessionIdentityChanged(owner, { ...owner, user: { id: "usr_2" } })).toBe(true);
    // Signing in or out is not a silent switch: the normal session flow handles it.
    expect(sessionIdentityChanged(null, owner)).toBe(false);
    expect(sessionIdentityChanged({ authenticated: false }, owner)).toBe(false);
    expect(sessionIdentityChanged(owner, { authenticated: false, branchId: null, user: null })).toBe(false);
  });

  it("broadcasts only after calls that change the session's user or branch", () => {
    expect(changesSessionIdentity("POST", "/api/v1/auth/switch-branch")).toBe(true);
    expect(changesSessionIdentity("post", "/api/v1/auth/login")).toBe(true);
    expect(changesSessionIdentity("POST", "/api/v1/auth/mfa/challenge")).toBe(true);
    expect(changesSessionIdentity("POST", "/api/v1/auth/logout")).toBe(false);
    expect(changesSessionIdentity("GET", "/api/v1/auth/switch-branch")).toBe(false);
    expect(changesSessionIdentity("POST", "/api/v1/members")).toBe(false);
  });

  it("sends detail pages of the old branch to their list and reloads the rest", () => {
    expect(pathAfterBranchChange("/members/view")).toBe("/members");
    expect(pathAfterBranchChange("/members/new")).toBeNull();
    expect(pathAfterBranchChange("/members/import")).toBeNull();
    expect(pathAfterBranchChange("/billing/invoice")).toBe("/billing");
    expect(pathAfterBranchChange("/leads/view")).toBe("/leads");
    expect(pathAfterBranchChange("/leads/new")).toBeNull();
    expect(pathAfterBranchChange("/classes/view")).toBe("/classes");
    expect(pathAfterBranchChange("/classes/new")).toBeNull();
    expect(pathAfterBranchChange("/trainers/view")).toBe("/trainers");
    expect(pathAfterBranchChange("/expenses")).toBeNull();
  });
});
