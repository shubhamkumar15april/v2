// F-10 (docs/audit/FINDINGS.md, owner decision): while a member's deletion request is pending, asking again returns
// that request (200) instead of filing another.
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const audit = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/server/services/audit", () => ({ audit }));
vi.mock("@/server/services/member-records", () => ({
  member: vi.fn(async () => ({ id: "mem_1" })),
  memberAccessSql: "'active'",
}));
vi.mock("@/server/features/members", () => ({
  membershipsSql: "SELECT 1",
}));

import { makeContext } from "@/server/api/context";
import { portalRoutes } from "@/server/features/portal";

async function requestDeletion(pendingId: string | null) {
  const sql: string[] = [];
  const db = {
    one: vi.fn(async (text: string) => {
      sql.push(text);
      return text.includes("status='pending'") && pendingId ? { id: pendingId } : undefined;
    }),
    rows: vi.fn(async (text: string) => {
      sql.push(text);
      return [];
    }),
    transaction: async <T>(fn: () => Promise<T>) => fn(),
  };
  const request = new NextRequest("http://localhost/api/v1/portal/member/deletion-request", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ reason: "Moving away" }),
  });
  const context = makeContext(request, db as never, {});
  context.session = { id: "s", userId: "usr_9", role: "member", memberId: "mem_1", branchId: "br_1" } as never;
  const route = portalRoutes.find((r) => r.method === "POST" && r.path === "/portal/member/deletion-request")!;
  const response = (await route.handler(context)) as Response;
  return { response, inserts: sql.filter((text) => text.startsWith("INSERT") && text.includes("deletion_requests")) };
}

describe("POST /portal/member/deletion-request (F-10)", () => {
  it("returns the pending request instead of filing a second one", async () => {
    audit.mockClear();
    const { response, inserts } = await requestDeletion("dsr_first");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: "dsr_first", status: "pending" });
    expect(inserts).toHaveLength(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it("files a new request when none is pending", async () => {
    audit.mockClear();
    const { response, inserts } = await requestDeletion(null);
    expect(response.status).toBe(201);
    expect(response.headers.get("Location")).toBe("/api/v1/portal");
    expect(inserts).toHaveLength(1);
    expect(audit).toHaveBeenCalledTimes(1);
  });
});
