import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { handler } = vi.hoisted(() => ({ handler: vi.fn(async () => ({ ok: true })) }));

vi.mock("@/server/api/registry", () => ({
  routes: [
    { method: "POST", path: "/expenses", access: ["owner", "manager"], handler },
    { method: "GET", path: "/expenses", access: ["owner", "manager"], handler },
    { method: "POST", path: "/auth/switch-branch", access: "session", handler },
  ],
}));

vi.mock("@/server/features/identity/session", () => ({
  sessionCookie: "forge_session",
  hasValidSessionCookie: () => true,
  validateCsrfRequest: () => null,
  csrf: () => undefined,
  authenticate: vi.fn(async (context: { session: unknown }) => {
    context.session = {
      id: "s1",
      userId: "usr_owner",
      role: "owner",
      branchId: "br_a",
      branchName: "Branch A",
      branchCurrency: "INR",
      branchTimeZone: "Asia/Kolkata",
      branchClosed: false,
      displayName: "Owner",
      email: "owner@example.test",
      expiresAt: new Date(Date.now() + 3_600_000),
      mustChangePassword: false,
      memberId: null,
      trainerId: null,
      authUserId: "auth_1",
      authSessionId: "auth_s1",
    };
  }),
}));

vi.mock("@/server/platform/capacity", () => ({
  capacityHeader: "X-Forge-Capacity",
  currentCapacity: async () => ({ level: "normal", reason: null }),
  capacityHeaderValue: () => null,
  writePaused: () => false,
  pausedDetail: () => "",
}));

vi.mock("@/server/platform/postgres", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/platform/postgres")>()),
  withDatabase: async (fn: (db: unknown) => unknown) => fn({}),
}));

import { branchChangedProblem } from "@/server/api/branch-guard";
import { dispatch } from "@/server/api/dispatch";
import { clearBurstThrottle } from "@/server/features/identity/credentials";

function request(method: string, path: string, branch?: string) {
  const headers: Record<string, string> = { cookie: "forge_session=token", host: "localhost:3000" };
  if (branch !== undefined) headers["x-forge-branch"] = branch;
  return new NextRequest(`http://localhost:3000/api/v1${path}`, { method, headers });
}

describe("branch guard (architecture review P-1)", () => {
  beforeEach(() => {
    handler.mockClear();
    clearBurstThrottle();
  });

  it("refuses a write sent for a branch that is no longer the session's, before the handler runs", async () => {
    const response = await dispatch(request("POST", "/expenses", "br_b"));
    expect(response.status).toBe(409);
    const body = (await response.json()) as { type: string; detail: string };
    expect(body.type).toBe("https://forge.invalid/problems/branch-changed");
    expect(body.detail).toBe("Your active branch was changed in another tab. Reload this page before saving.");
    expect(handler).not.toHaveBeenCalled();
  });

  it("lets the write through when the branch matches or the header is absent", async () => {
    expect((await dispatch(request("POST", "/expenses", "br_a"))).status).toBe(200);
    expect((await dispatch(request("POST", "/expenses"))).status).toBe(200);
    expect((await dispatch(request("POST", "/expenses", " "))).status).toBe(200);
    expect(handler).toHaveBeenCalledTimes(3);
  });

  it("refuses a read for another branch too, so a screen never shows one branch's data under another's name", async () => {
    const response = await dispatch(request("GET", "/expenses", "br_b"));
    expect(response.status).toBe(409);
    const body = (await response.json()) as { type: string; detail: string };
    expect(body.type).toBe("https://forge.invalid/problems/branch-changed");
    expect(body.detail).toBe("Your active branch has changed. Reload this page.");
    expect(handler).not.toHaveBeenCalled();
    expect((await dispatch(request("GET", "/expenses", "br_a"))).status).toBe(200);
    expect((await dispatch(request("GET", "/expenses"))).status).toBe(200);
  });

  it("never blocks the auth calls that change the session", async () => {
    expect((await dispatch(request("POST", "/auth/switch-branch", "br_b"))).status).toBe(200);
  });

  it("matches the .NET BranchGuard rules", () => {
    const session = { branchId: "br_a" };
    const route = { path: "/members", access: ["owner"] as const };
    expect(branchChangedProblem("PATCH", route, "br_b", session)?.status).toBe(409);
    expect(branchChangedProblem("DELETE", route, "br_b", session)?.code).toBe("branch-changed");
    expect(branchChangedProblem("HEAD", route, "br_b", session)?.status).toBe(409);
    expect(branchChangedProblem("OPTIONS", route, "br_b", session)).toBeNull();
    expect(branchChangedProblem("GET", { path: "/session", access: "public" }, "br_b", session)).toBeNull();
    expect(branchChangedProblem("POST", { path: "/setup", access: "public" }, "br_b", session)).toBeNull();
    expect(branchChangedProblem("POST", { path: "/session", access: "session" }, "br_b", session)).toBeNull();
    expect(branchChangedProblem("POST", route, "br_b", null)).toBeNull();
  });
});
