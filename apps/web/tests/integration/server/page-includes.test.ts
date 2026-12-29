import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import contract from "../../../../../packages/api-contract/openapi.json";

vi.mock("server-only", () => ({}));

import { makeContext, type Context, type Route } from "@/server/api/context";
import { pageIncludes, withPageIncludes } from "@/server/api/page-includes";
import { PageInParts } from "@/server/api/page-stream";
import { Problem } from "@/server/domain/problem";
import { routes } from "@/server/api/registry";
import { enrollFeeds, workspaceRoutes } from "@/server/api/workspaces";
import { desk, management, owners, type Role, type Session } from "@/server/domain/access";

/** Every page and included part as a fake GET route that echoes what it was called with. */
function fakeRoutes(
  overrides: Partial<Record<string, Route["handler"]>> = {},
  settings: Record<string, Partial<Route>> = {},
) {
  const feeds = [...Object.values(pageIncludes).flatMap((page) => page.feeds), ...enrollFeeds];
  const paths = [...Object.keys(pageIncludes), ...feeds.map((feed) => feed.path)];
  return [...new Set(paths)].map<Route>((path) => ({
    method: "GET",
    path,
    access: "session",
    handler:
      overrides[path] ??
      (async (c: Context) => {
        c.headers.set("ETag", `"${path}"`);
        return { path, query: Object.fromEntries(c.query), id: c.params.id ?? null };
      }),
    ...settings[path],
  }));
}

function ctx(path: string, role: Role | null, params: Record<string, string> = {}, session: Partial<Session> = {}) {
  const context = makeContext(new NextRequest(`http://127.0.0.1/api/v1${path}`), {} as never, params);
  if (role === null) return context;
  context.session = {
    id: "sess_1",
    userId: "usr_1",
    role,
    branchId: "br_1",
    branchName: "Main",
    branchCurrency: "INR",
    branchTimeZone: "Asia/Kolkata",
    branchClosed: false,
    displayName: "U",
    email: "u@example.com",
    expiresAt: new Date(Date.now() + 3600_000),
    mustChangePassword: false,
    memberId: null,
    trainerId: null,
    authUserId: "auth_1",
    authSessionId: "asess_1",
    ...session,
  };
  return context;
}

interface Echo {
  path: string;
  query: Record<string, string>;
  id: string | null;
}
type Answer = Echo & { included?: Record<string, Echo | null> & { unavailable: string[] } };

const run = async (list: Route[], path: string, context: Context) => {
  const answer = await list.find((r) => r.path === path)!.handler(context);
  return (answer instanceof PageInParts ? await answer.whole() : answer) as Answer;
};

describe("what a page's read can include", () => {
  it("is the list the contract names, on routes that exist", () => {
    for (const [path, page] of Object.entries(pageIncludes)) {
      expect(routes.some((r) => r.method === "GET" && r.path === path)).toBe(true);
      const operation = (
        contract.paths as Record<string, { get?: { parameters?: { name: string; schema: unknown }[] } }>
      )[`/api/v1${path}`]!.get!;
      const include = operation.parameters?.find((parameter) => parameter.name === "include");
      expect(include?.schema, path).toEqual({
        type: "array",
        items: { type: "string", enum: page.feeds.map((feed) => feed.key) },
      });
    }
    const documented = Object.entries(contract.paths as Record<string, { get?: { parameters?: { name: string }[] } }>)
      .filter(([, item]) => item.get?.parameters?.some((parameter) => parameter.name === "include"))
      .map(([path]) => path.replace("/api/v1", ""));
    expect(documented.sort()).toEqual(Object.keys(pageIncludes).sort());
  });

  it("changes nothing for a request that does not ask for more", async () => {
    const context = ctx("/members/m_1", "owner", { id: "m_1" });
    const body = await run(withPageIncludes(fakeRoutes()), "/members/{id}", context);
    expect(body).toEqual({ path: "/members/{id}", query: {}, id: "m_1" });
  });

  it("adds only the asked parts, each with its own fixed query, and keeps the page's own query and ETag", async () => {
    const list = withPageIncludes(fakeRoutes());
    const member = ctx("/members/m_1?include=biometricMappings,plans", "owner", { id: "m_1" });
    const body = await run(list, "/members/{id}", member);
    expect(body).toMatchObject({ path: "/members/{id}", query: {}, id: "m_1" });
    expect(Object.keys(body.included!)).toEqual(["plans", "biometricMappings", "unavailable"]);
    expect(body.included!.biometricMappings!.query).toEqual({ memberId: "m_1" });
    expect(member.headers.get("ETag")).toBe('"/members/{id}"');

    const search = await run(list, "/members", ctx("/members?q=asha&limit=25&include=trainers", "owner"));
    expect(search.query).toEqual({ q: "asha", limit: "25" });
    expect(search.included!.trainers!.query).toEqual({});

    const home = await run(list, "/overview", ctx("/overview?include=insights,renewals,audit", "owner"));
    expect(home.included).toMatchObject({
      insights: { query: { period: "30d" } },
      renewals: { query: { renewalDue: "true", limit: "10" } },
      audit: { query: { limit: "20" } },
      unavailable: [],
    });
  });

  it("refuses a name that is not on the page's list, before reading anything", async () => {
    const read = vi.fn(async () => ({}));
    const list = withPageIncludes(fakeRoutes({ "/classes": read }));
    for (const include of ["audit", "trainers,audit", "", "/audit", "toString"]) {
      await expect(run(list, "/classes", ctx(`/classes?include=${include}`, "owner"))).rejects.toMatchObject({
        status: 400,
        code: "validation-error",
      });
    }
    expect(read).not.toHaveBeenCalled();
  });

  it("leaves out what the caller's role may not read, without calling it a failure", async () => {
    const audit = vi.fn(async () => ({}));
    const list = withPageIncludes(
      fakeRoutes({ "/audit": audit }, { "/insights/summary": { access: management }, "/audit": { access: owners } }),
    );
    const body = await run(list, "/overview", ctx("/overview?include=insights,classes,audit", "reception"));
    expect(body.included).toMatchObject({
      insights: null,
      audit: null,
      classes: { path: "/classes" },
      unavailable: [],
    });
    expect(audit).not.toHaveBeenCalled();
  });

  it("sends the gym desk part by part, as the same JSON, and stops reading when nobody listens", async () => {
    const started: string[] = [];
    let release = () => {};
    const audit = new Promise<void>((resolve) => (release = resolve));
    const list = withPageIncludes(
      fakeRoutes({
        "/classes": async () => {
          started.push("classes");
          throw new Problem(500, "internal-error", "boom");
        },
        "/audit": async () => {
          started.push("audit");
          await audit;
          return { note: "a\nb" };
        },
      }),
    );
    const open = async () =>
      (await list
        .find((r) => r.path === "/overview")!
        .handler(ctx("/overview?include=classes,audit", "owner"))) as PageInParts;

    const { body, sent } = (await open()).stream();
    const reader = body.pipeThrough(new TextDecoderStream() as ReadableWritablePair<string, Uint8Array>).getReader();
    let text = "";
    while (!text.includes('"classes":null,\n')) text += (await reader.read()).value ?? "";
    // The slow part is still being read, and the page itself is already here.
    expect(text.split("\n")[0]).toBe('{"path":"/overview","query":{},"id":null,"included":{');
    release();
    for (let next = await reader.read(); !next.done; next = await reader.read()) text += next.value;
    await sent;
    expect(JSON.parse(text)).toEqual({
      path: "/overview",
      query: {},
      id: null,
      included: { classes: null, audit: { note: "a\nb" }, unavailable: ["classes"] },
    });
    expect(text.split("\n")).toHaveLength(4);

    started.length = 0;
    const left = (await open()).stream();
    await left.body.cancel();
    await left.sent;
    expect(started).toEqual(["classes"]);
  });

  it("gives an API key only parts that are in the public API and its scopes", async () => {
    const open = { publicApi: { scope: "members:read" } } as Partial<Route>;
    const other = { publicApi: { scope: "plans:read" } } as Partial<Route>;
    const list = withPageIncludes(fakeRoutes({}, { "/trainers": open, "/plans": other }));
    const apiKey = { id: "key_1", scopes: ["members:read"] } as unknown as Session["apiKey"];
    const context = ctx("/members/m_1?include=trainers,plans,biometrics", "owner", { id: "m_1" }, { apiKey });
    const body = await run(list, "/members/{id}", context);
    expect(body.included).toMatchObject({ trainers: { path: "/trainers" }, plans: null, biometrics: null });
  });

  it("names a part that failed, and fails when the page's own read does", async () => {
    const failing = (status: number) => async () => {
      throw new Problem(status, "internal-error", "boom");
    };
    const soft = withPageIncludes(fakeRoutes({ "/classes": failing(500) }));
    const body = await run(soft, "/overview", ctx("/overview?include=classes,renewals", "owner"));
    expect(body.included).toMatchObject({ classes: null, renewals: { path: "/members" }, unavailable: ["classes"] });

    const hard = withPageIncludes(fakeRoutes({ "/members/{id}": failing(404) }));
    await expect(
      run(hard, "/members/{id}", ctx("/members/x?include=plans", "owner", { id: "x" })),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("adds nothing to the session of a visitor or of a user who must choose a password", async () => {
    const list = withPageIncludes(fakeRoutes());
    const asked = "/session?include=branches,overview";
    expect(await run(list, "/session", ctx(asked, null))).not.toHaveProperty("included");
    const temporary = ctx(asked, "owner", {}, { mustChangePassword: true });
    expect(await run(list, "/session", temporary)).not.toHaveProperty("included");
  });

  it("opens the health pages with the member's own record, or one of the trainer's members", async () => {
    const trainer = { member: null, trainer: { assignedMembers: [{ id: "m_1" }, { id: "m_2" }] } };
    const page = (portal: object) => withPageIncludes(fakeRoutes({ "/portal": async () => portal }));
    const opened = async (portal: object, query: string) =>
      (await run(page(portal), "/portal", ctx(`/portal?${query}`, "trainer"))).included!.workouts?.id ?? null;
    expect(await opened(trainer, "include=workouts")).toBe("m_1");
    expect(await opened(trainer, "include=workouts&memberId=m_2")).toBe("m_2");
    expect(await opened(trainer, "include=workouts&memberId=m_other")).toBe("m_1");
    expect(await opened({ member: { member: { id: "m_9" } }, trainer: null }, "include=workouts&memberId=m_2")).toBe(
      "m_9",
    );
    expect(await opened({ member: null, trainer: { assignedMembers: [] } }, "include=workouts")).toBeNull();
  });

  it("refuses to start when a page or a part points at a route that does not exist", () => {
    expect(() => withPageIncludes([])).toThrow(/missing route/);
    expect(() => workspaceRoutes([])).toThrow(/missing route/);
  });
});

describe("the read Enroll and pay opens with", () => {
  const open = (list: Route[], query = "", role: Role = "reception") =>
    run(workspaceRoutes(list), "/enroll/workspace", ctx(`/enroll/workspace${query}`, role)) as unknown as Promise<
      Record<string, Echo | null> & { unavailable: string[] }
    >;

  it("needs plans and trainers, and adds the chosen person", async () => {
    expect(routes.find((r) => r.path === "/enroll/workspace")?.access).toEqual(desk);
    const body = await open(fakeRoutes(), "?memberId=m_1");
    expect(body).toMatchObject({ plans: { path: "/plans" }, member: { id: "m_1" }, lead: null, unavailable: [] });
    const failing = async () => {
      throw new Problem(500, "internal-error", "boom");
    };
    expect((await open(fakeRoutes({ "/leads/{id}": failing }), "?leadId=l_1")).unavailable).toEqual(["lead"]);
    await expect(open(fakeRoutes({ "/plans": failing }))).rejects.toMatchObject({ status: 500 });
    const closed = { "/plans": { access: desk } };
    await expect(open(fakeRoutes({}, closed), "", "member")).rejects.toMatchObject({ status: 403 });
    await expect(open(fakeRoutes(), "?limit=500")).rejects.toMatchObject({ status: 400 });
  });
});
