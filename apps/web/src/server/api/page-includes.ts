import type { Context, Route } from "./context";
import { needsTwoStepSetup } from "../domain/access";
import { Problem } from "../domain/problem";
import { mayCall } from "./permission";
import { PageInParts, type PagePart } from "./page-stream";

/**
 * One request opens a page (docs/architecture/api-platform.md, "One read per page"). The page's own read takes an
 * `include` list of what else the page shows, and answers with its usual body plus `included`:
 *
 *   GET /classes?from=…&include=trainers  →  { items, nextCursor, included: { trainers: { items, … }, unavailable: [] } }
 *
 * The session is checked once, one pooled connection is used and one rate-limit slot is spent. Each included part is an
 * existing GET operation run in-process with a fixed query, so its logic, validation and SQL are unchanged and its own
 * `access` rule is checked against the caller. The names are a fixed list per operation: a client can only choose from
 * it, never name a route or pass a query on. A part the caller may not read is null; one that failed is null and listed
 * in `unavailable`, and never fails the page. Mirrored by `PageIncludes` in .NET.
 */
export interface Feed {
  key: string;
  path: string;
  query?: (context: Context) => Record<string, string>;
  /** The feed's record id, from the query or what was read before it; null leaves the feed out (null, not "unavailable"). */
  id?: (context: Context, done: unknown) => string | null;
  /** A required feed's error fails the whole response (composed reads of workspaces.ts only). */
  required?: boolean;
}

interface PageInclude {
  feeds: Feed[];
  /** Query parameters that only the included parts use, kept from the page's own read. */
  accepts?: string[];
  /** Send each part as soon as it is read (page-stream.ts). For the pages whose screens show them one by one. */
  inParts?: boolean;
}

export type ResolvedFeed = Feed & { route: Route };

export function resolveFeeds(routes: readonly Route[], feeds: readonly Feed[]): ResolvedFeed[] {
  return feeds.map((feed) => {
    const route = routes.find((r) => r.method === "GET" && r.path === feed.path);
    if (!route) throw new Error(`Feed ${feed.key} points at missing route GET ${feed.path}`);
    return { ...feed, route };
  });
}

/** Whether the caller could read the feed on its own. An API key reads only what is part of the public API. */
export function mayRead(context: Context, route: Route): boolean {
  const key = context.session?.apiKey;
  if (key) return !!route.publicApi && (!route.publicApi.scope || key.scopes.includes(route.publicApi.scope));
  if (route.access === "public" || route.access === "session") return true;
  return route.access !== "api-key" && !!context.session && mayCall(context.session, route);
}

export async function runFeed(context: Context, feed: ResolvedFeed, id: string | null): Promise<unknown> {
  const sub: Context = {
    ...context,
    params: id === null ? context.params : { id },
    query: new URLSearchParams(feed.query?.(context) ?? {}),
    // Per-feed headers so a feed's ETag or Location never leaks onto the combined response.
    headers: new Headers(),
  };
  const result = await feed.route.handler(sub);
  return result instanceof Response ? result.json() : result;
}

const trainers: Feed = { key: "trainers", path: "/trainers" };
const plans: Feed = { key: "plans", path: "/plans" };
const biometrics: Feed = { key: "biometrics", path: "/integrations/biometrics" };
const staffNames: Feed = { key: "staff", path: "/users", query: () => ({ limit: "100" }) };

/** The member a health page opens with: a member's own record, else the one asked for or the trainer's first. */
function portalMemberId(context: Context, page: unknown): string | null {
  const portal = page as {
    member: { member: { id: string } } | null;
    trainer: { assignedMembers: { id: string }[] } | null;
  };
  if (portal.member) return portal.member.member.id;
  const assigned = portal.trainer?.assignedMembers ?? [];
  const wanted = context.query.get("memberId");
  return (assigned.find((member) => member.id === wanted) ?? assigned[0])?.id ?? null;
}

/** What the gym desk shows beside its counters. The app start can bring it too, so opening the app there is one request. */
const home: Feed[] = [
  { key: "insights", path: "/insights/summary", query: () => ({ period: "30d" }) },
  { key: "renewals", path: "/members", query: () => ({ renewalDue: "true", limit: "10" }) },
  { key: "classes", path: "/classes" },
  { key: "audit", path: "/audit", query: () => ({ limit: "20" }) },
];

/** What each page's read can include, by the read's path. */
export const pageIncludes: Readonly<Record<string, PageInclude>> = {
  // The app start. Signed out, or with a temporary password, only the session comes back.
  "/session": {
    feeds: [
      { key: "branches", path: "/branches" },
      { key: "preferences", path: "/me/preferences" },
      { key: "overview", path: "/overview" },
      { key: "alerts", path: "/alerts" },
      ...home,
    ],
    inParts: true,
  },
  "/overview": { feeds: home, inParts: true },
  "/members": { feeds: [trainers, { key: "overview", path: "/overview" }] },
  "/members/{id}": {
    feeds: [
      trainers,
      plans,
      biometrics,
      {
        key: "biometricMappings",
        path: "/integrations/biometrics/mappings",
        query: (c) => ({ memberId: c.params.id ?? "" }),
      },
    ],
  },
  "/attendance": { feeds: [biometrics, { key: "members", path: "/members", query: () => ({ limit: "6" }) }] },
  "/integrations/biometrics/punches": { feeds: [biometrics] },
  "/classes": { feeds: [trainers] },
  "/renewals": {
    feeds: [{ key: "inactive", path: "/members/inactive", query: () => ({ days: "14", limit: "50" }) }],
  },
  "/maintenance": { feeds: [{ key: "assets", path: "/assets", query: () => ({ limit: "200" }) }, staffNames] },
  "/shifts": { feeds: [staffNames] },
  // Settings, Organization: roles and assignments.
  "/organization": {
    feeds: [
      { key: "assignments", path: "/role-assignments", query: () => ({ limit: "50" }) },
      { key: "invitations", path: "/invitations", query: () => ({ status: "open", limit: "50" }) },
    ],
  },
  "/trainers/{id}": {
    feeds: [
      { key: "members", path: "/members", query: (c) => ({ trainerId: c.params.id ?? "", limit: "50" }) },
      { key: "classes", path: "/classes", query: (c) => ({ trainerId: c.params.id ?? "" }) },
    ],
  },
  "/portal": {
    feeds: [
      { key: "workouts", path: "/members/{id}/workout-plans", id: portalMemberId },
      { key: "assessments", path: "/members/{id}/assessments", id: portalMemberId },
    ],
    accepts: ["memberId"],
  },
};

/** The asked parts in the page's own order, or null when the request asks for none. */
function askedFeeds(context: Context, feeds: readonly ResolvedFeed[]): ResolvedFeed[] | null {
  const lists = context.query.getAll("include");
  if (!lists.length) return null;
  const names = lists.join(",").split(",");
  if (names.some((name) => !feeds.some((feed) => feed.key === name))) {
    throw new Problem(400, "validation-error", "Invalid include.");
  }
  return feeds.filter((feed) => names.includes(feed.key));
}

/** Sequential on purpose: one pg client runs one query at a time, and the whole page holds one connection. */
async function* readParts(context: Context, page: unknown, asked: readonly ResolvedFeed[]): AsyncGenerator<PagePart> {
  for (const feed of asked) {
    const part: PagePart = { key: feed.key, body: null, failed: false };
    const id = feed.id ? feed.id(context, page) : null;
    if ((!feed.id || id !== null) && mayRead(context, feed.route)) {
      try {
        part.body = await runFeed(context, feed, id);
      } catch {
        part.failed = true;
      }
    }
    yield part;
  }
}

function withInclude(
  route: Route,
  feeds: readonly ResolvedFeed[],
  { accepts = [], inParts = false }: PageInclude,
): Route {
  return {
    ...route,
    async handler(context) {
      const asked = askedFeeds(context, feeds);
      if (!asked) return route.handler(context);
      const query = new URLSearchParams(context.query);
      for (const name of ["include", ...accepts]) query.delete(name);
      const answer = await route.handler({ ...context, query });
      if (answer instanceof Response && !answer.ok) return answer;
      const page: unknown = answer instanceof Response ? await answer.json() : answer;
      if (!context.session || context.session.mustChangePassword || needsTwoStepSetup(context.session)) return page;
      const parts = new PageInParts(page as object, readParts(context, page, asked));
      return inParts ? parts : parts.whole();
    },
  };
}

/** The same routes, with `include` on the reads that open a page. */
export function withPageIncludes(routes: readonly Route[]): Route[] {
  const pages = new Map(
    Object.entries(pageIncludes).map(([path, page]) => {
      if (!routes.some((r) => r.method === "GET" && r.path === path)) throw new Error(`missing route GET ${path}`);
      return [path, { feeds: resolveFeeds(routes, page.feeds), page }] as const;
    }),
  );
  return routes.map((route) => {
    const found = route.method === "GET" ? pages.get(route.path) : undefined;
    return found ? withInclude(route, found.feeds, found.page) : route;
  });
}
