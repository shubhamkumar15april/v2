// The member and trainer portals send the branch's IANA zone (`timeZone`), so the portal shows class times in
// branch time instead of UTC.
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/services/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/server/features/members", () => ({
  member: vi.fn(async () => ({
    id: "mem_1",
    memberCode: "M-1",
    firstName: "Pia",
    lastName: "Rao",
    phone: null,
    email: null,
  })),
  memberAccess: vi.fn(async () => "active"),
  membershipRows: vi.fn(async () => []),
}));
vi.mock("@/server/features/branches", () => ({
  branch: vi.fn(async () => ({ id: "br_1", timeZone: "Asia/Kolkata", currency: "INR" })),
}));

import { makeContext } from "@/server/api/context";
import { portalRoutes } from "@/server/features/portal";

async function getPortal(path: "/portal/member" | "/portal/trainer", session: Record<string, string>) {
  const db = {
    one: vi.fn(async () => ({
      trainerId: "trn_1",
      assignedMembers: [],
      upcomingClasses: [],
      maintenanceTasks: [],
      announcements: [],
    })),
    rows: vi.fn(async () => []),
    transaction: async <T>(fn: () => Promise<T>) => fn(),
  };
  const context = makeContext(new NextRequest(`http://localhost/api/v1${path}`), db as never, {});
  context.session = { id: "s", branchId: "br_1", ...session } as never;
  const route = portalRoutes.find((r) => r.method === "GET" && r.path === path)!;
  return (await route.handler(context)) as Record<string, unknown>;
}

describe("portal time zone", () => {
  it("GET /portal/member includes the branch zone", async () => {
    const body = await getPortal("/portal/member", { userId: "usr_9", role: "member", memberId: "mem_1" });
    expect(body.timeZone).toBe("Asia/Kolkata");
    expect(Object.keys(body)).toEqual([
      "member",
      "memberships",
      "invoices",
      "recentAttendance",
      "upcomingBookings",
      "announcements",
      "timeZone",
    ]);
  });

  it("GET /portal/trainer includes the branch zone", async () => {
    const body = await getPortal("/portal/trainer", { userId: "usr_8", role: "trainer", trainerId: "trn_1" });
    expect(body.timeZone).toBe("Asia/Kolkata");
    expect(body.trainerId).toBe("trn_1");
  });
});
