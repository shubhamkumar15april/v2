// The member and trainer portals send the branch's IANA zone (`timeZone`), so the portal shows class times in
// branch time instead of UTC.
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/services/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/server/services/member-records", () => ({
  member: vi.fn(async () => ({
    id: "mem_1",
    memberCode: "M-1",
    firstName: "Pia",
    lastName: "Rao",
    phone: null,
    email: null,
  })),
  memberAccessSql: "'active'",
}));
vi.mock("@/server/features/members", () => ({
  membershipsSql: "SELECT 1",
}));
vi.mock("@/server/services/branches", () => ({
  branch: vi.fn(),
  sessionBranch: () => ({ id: "br_1", name: "Main", timeZone: "Asia/Kolkata", currency: "INR" }),
}));

import { makeContext } from "@/server/api/context";
import { portalRoutes } from "@/server/features/portal";

async function getPortal(session: Record<string, string>) {
  const db = {
    one: vi.fn(async () => ({
      trainerId: "trn_1",
      assignedMembers: [],
      upcomingClasses: [],
      maintenanceTasks: [],
      announcements: [],
      accessStatus: "active",
      memberships: [],
      invoices: [],
      recentAttendance: [],
      upcomingBookings: [],
    })),
    rows: vi.fn(async () => []),
    transaction: async <T>(fn: () => Promise<T>) => fn(),
  };
  const context = makeContext(new NextRequest("http://localhost/api/v1/portal"), db as never, {});
  context.session = { id: "s", branchId: "br_1", ...session } as never;
  const route = portalRoutes.find((r) => r.method === "GET" && r.path === "/portal")!;
  return (await route.handler(context)) as Record<"member" | "trainer", Record<string, unknown> | null>;
}

describe("portal time zone", () => {
  it("GET /portal gives a member their own half, with the branch zone", async () => {
    const { member: body, trainer } = await getPortal({ userId: "usr_9", role: "member", memberId: "mem_1" });
    expect(trainer).toBeNull();
    expect(body?.timeZone).toBe("Asia/Kolkata");
    expect(Object.keys(body!)).toEqual([
      "member",
      "memberships",
      "invoices",
      "recentAttendance",
      "upcomingBookings",
      "announcements",
      "timeZone",
    ]);
  });

  it("GET /portal gives a trainer their own half, with the branch zone", async () => {
    const { trainer: body, member } = await getPortal({ userId: "usr_8", role: "trainer", trainerId: "trn_1" });
    expect(member).toBeNull();
    expect(body?.timeZone).toBe("Asia/Kolkata");
    expect(body?.trainerId).toBe("trn_1");
  });
});
