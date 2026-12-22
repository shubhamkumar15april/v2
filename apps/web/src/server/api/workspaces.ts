import type { Context, Route } from "./context";
import { desk, staff } from "../domain/access";
import { queryKeys } from "./input";
import { forbidden } from "./problem";

/**
 * Aggregated screen reads (APIConsolidationPlan C1/C2).
 *
 * A screen that used to fire N requests now fires one: the session is authenticated once, one pooled database
 * connection is used, and one rate-limit slot is spent. Each feed is an existing GET operation run in-process with
 * its own query, so business logic, validation and SQL are unchanged, and each feed's own `access` rule is checked
 * against the caller's role. Feeds are a fixed server-side list: clients cannot name routes.
 */
interface Feed {
  key: string;
  path: string;
  query?: (context: Context) => Record<string, string>;
  /** A required feed's error fails the whole response; optional feeds fail soft (null + listed in `unavailable`). */
  required?: boolean;
}

type Resolved = Feed & { route: Route };

function resolve(routes: readonly Route[], feeds: Feed[]): Resolved[] {
  return feeds.map((feed) => {
    const route = routes.find((r) => r.method === "GET" && r.path === feed.path);
    if (!route) throw new Error(`Workspace feed ${feed.key} points at missing route GET ${feed.path}`);
    return { ...feed, route };
  });
}

function allowed(context: Context, route: Route): boolean {
  if (route.access === "public" || route.access === "session") return true;
  const role = context.session?.role;
  return role !== undefined && route.access.includes(role);
}

async function runFeed(context: Context, feed: Resolved): Promise<unknown> {
  const sub: Context = {
    ...context,
    query: new URLSearchParams(feed.query?.(context) ?? {}),
    // Per-feed headers so a feed's ETag or Location never leaks onto the combined response.
    headers: new Headers(),
  };
  const result = await feed.route.handler(sub);
  return result instanceof Response ? result.json() : result;
}

function compose(feeds: Resolved[]) {
  return async (context: Context) => {
    queryKeys(context, []);
    const body: Record<string, unknown> = {};
    const unavailable: string[] = [];
    // Sequential on purpose: one pg client runs one query at a time, and the whole screen holds one connection.
    for (const feed of feeds) {
      if (!allowed(context, feed.route)) {
        if (feed.required) forbidden();
        body[feed.key] = null;
        continue;
      }
      try {
        body[feed.key] = await runFeed(context, feed);
      } catch (error) {
        if (feed.required) throw error;
        body[feed.key] = null;
        unavailable.push(feed.key);
      }
    }
    return { ...body, unavailable };
  };
}

export const overviewWorkspaceFeeds: Feed[] = [
  { key: "overview", path: "/overview", required: true },
  { key: "insights", path: "/insights/summary", query: () => ({ period: "30d" }) },
  { key: "renewals", path: "/members", query: () => ({ renewalDue: "true", limit: "10" }) },
  { key: "openInvoices", path: "/invoices", query: () => ({ status: "open", limit: "20" }) },
  { key: "classes", path: "/classes" },
  { key: "plans", path: "/plans" },
  { key: "audit", path: "/audit", query: () => ({ limit: "6" }) },
];

export const memberWorkspaceFeeds: Feed[] = [
  { key: "member", path: "/members/{id}", required: true },
  { key: "trainers", path: "/trainers" },
  { key: "plans", path: "/plans" },
  { key: "messagingConsent", path: "/members/{id}/messaging-consent" },
  { key: "biometrics", path: "/integrations/biometrics" },
  {
    key: "biometricMappings",
    path: "/integrations/biometrics/mappings",
    query: (c) => ({ memberId: c.params.id ?? "" }),
  },
];

export function workspaceRoutes(routes: readonly Route[]): Route[] {
  return [
    {
      method: "GET",
      path: "/overview/workspace",
      access: desk,
      handler: compose(resolve(routes, overviewWorkspaceFeeds)),
    },
    {
      method: "GET",
      path: "/members/{id}/workspace",
      access: staff,
      handler: compose(resolve(routes, memberWorkspaceFeeds)),
    },
  ];
}
