import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { makeContext, type Context, type Route } from "@/server/api/context";
import { routes } from "@/server/api/registry";
import { memberWorkspaceFeeds, overviewWorkspaceFeeds, workspaceRoutes } from "@/server/api/workspaces";
import { desk, management, owners, staff } from "@/server/domain/access";
import { Problem } from "@/server/api/problem";
import type { Role } from "@/server/domain/access";

/** Every feed path as a fake GET route that echoes what it was called with. */
function fakeRoutes(
  overrides: Partial<Record<string, Route["handler"]>> = {},
  access: Record<string, Route["access"]> = {},
) {
  const paths = [...overviewWorkspaceFeeds, ...memberWorkspaceFeeds].map((f) => f.path);
  return [...new Set(paths)].map<Route>((path) => ({
    method: "GET",
    path,
    access: access[path] ?? "session",
    handler:
      overrides[path] ??
      (async (c: Context) => {
        c.headers.set("ETag", '"7"');
        return { path, query: Object.fromEntries(c.query), id: c.params.id ?? null };
      }),
  }));
}

function ctx(url: string, role: Role, params: Record<string, string> = {}) {
  const context = makeContext(new NextRequest(url), {} as never, params);
  context.session = {
    id: "sess_1",
    userId: "usr_1",
    role,
    branchId: "br_1",
    branchName: "Main",
    displayName: "U",
    email: "u@example.com",
    expiresAt: new Date(Date.now() + 3600_000),
    mustChangePassword: false,
    memberId: null,
    trainerId: null,
    authUserId: "auth_1",
    authSessionId: "asess_1",
  };
  return context;
}

const handlerFor = (list: Route[], path: string) => list.find((r) => r.path === path)!.handler;

describe("aggregated workspace reads", () => {
  it("are registered against real routes with the same access as their primary feed", () => {
    const overview = routes.find((r) => r.method === "GET" && r.path === "/overview/workspace");
    const member = routes.find((r) => r.method === "GET" && r.path === "/members/{id}/workspace");
    expect(overview?.access).toEqual(desk);
    expect(member?.access).toEqual(staff);
    expect(routes.find((r) => r.method === "GET" && r.path === "/overview")?.access).toEqual(desk);
    expect(routes.find((r) => r.method === "GET" && r.path === "/members/{id}")?.access).toEqual(staff);
  });

  it("runs each feed with its own query and params and keeps feed headers off the combined response", async () => {
    const handler = handlerFor(workspaceRoutes(fakeRoutes()), "/members/{id}/workspace");
    const context = ctx("http://127.0.0.1/api/v1/members/m_1/workspace", "owner", { id: "m_1" });
    const body = (await handler(context)) as Record<string, { query: Record<string, string>; id: string | null }>;
    expect(body.member).toMatchObject({ id: "m_1", query: {} });
    expect(body.biometricMappings).toMatchObject({ query: { memberId: "m_1" } });
    expect(body.unavailable).toEqual([]);
    expect(context.headers.get("ETag")).toBeNull();

    const overview = (await handlerFor(
      workspaceRoutes(fakeRoutes()),
      "/overview/workspace",
    )(ctx("http://127.0.0.1/api/v1/overview/workspace", "owner"))) as Record<string, { query: Record<string, string> }>;
    expect(overview.insights?.query).toEqual({ period: "30d" });
    expect(overview.renewals?.query).toEqual({ renewalDue: "true", limit: "10" });
    expect(overview.openInvoices?.query).toEqual({ status: "open", limit: "20" });
    expect(overview.audit?.query).toEqual({ limit: "6" });
  });

  it("applies each feed's own role rule: forbidden feeds are null and not reported as failures", async () => {
    const list = workspaceRoutes(
      fakeRoutes({}, { "/insights/summary": management, "/audit": owners, "/overview": desk }),
    );
    const body = (await handlerFor(
      list,
      "/overview/workspace",
    )(ctx("http://127.0.0.1/api/v1/overview/workspace", "reception"))) as Record<string, unknown>;
    expect(body.insights).toBeNull();
    expect(body.audit).toBeNull();
    expect(body.overview).not.toBeNull();
    expect(body.unavailable).toEqual([]);

    await expect(
      handlerFor(list, "/overview/workspace")(ctx("http://127.0.0.1/api/v1/overview/workspace", "trainer")),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("fails soft on optional feeds and hard on the required one", async () => {
    const failing = async () => {
      throw new Problem(500, "internal-error", "boom");
    };
    const soft = workspaceRoutes(fakeRoutes({ "/classes": failing }));
    const body = (await handlerFor(
      soft,
      "/overview/workspace",
    )(ctx("http://127.0.0.1/api/v1/overview/workspace", "owner"))) as Record<string, unknown>;
    expect(body.classes).toBeNull();
    expect(body.unavailable).toEqual(["classes"]);

    const missingMember = async () => {
      throw new Problem(404, "not-found", "Member not found.");
    };
    const hard = workspaceRoutes(fakeRoutes({ "/members/{id}": missingMember }));
    await expect(
      handlerFor(
        hard,
        "/members/{id}/workspace",
      )(ctx("http://127.0.0.1/api/v1/members/x/workspace", "owner", { id: "x" })),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("rejects query parameters so clients cannot steer the feeds", async () => {
    await expect(
      handlerFor(
        workspaceRoutes(fakeRoutes()),
        "/overview/workspace",
      )(ctx("http://127.0.0.1/api/v1/overview/workspace?limit=500", "owner")),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("refuses to build when a feed points at a route that does not exist", () => {
    expect(() => workspaceRoutes([])).toThrow(/missing route/);
  });
});
