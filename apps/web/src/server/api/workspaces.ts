import type { Context, Route } from "./context";
import { desk } from "../domain/access";
import { queryKeys } from "./input";
import { mayRead, resolveFeeds, runFeed, type Feed } from "./page-includes";
import { forbidden } from "../domain/problem";

/**
 * The one page that is not about a list or record of its own: Enroll and pay puts plans, trainers and the chosen person
 * together, so it has a read composed of theirs. Every other page asks its own read to `include` the rest
 * (page-includes.ts). Mirrored by Forge.Modules.Workspaces in .NET.
 */
export const enrollFeeds: Feed[] = [
  { key: "plans", path: "/plans", required: true },
  { key: "trainers", path: "/trainers", required: true },
  { key: "member", path: "/members/{id}", id: (c) => c.query.get("memberId") || null },
  { key: "lead", path: "/leads/{id}", id: (c) => c.query.get("leadId") || null },
];

export function workspaceRoutes(routes: readonly Route[]): Route[] {
  const feeds = resolveFeeds(routes, enrollFeeds);
  return [
    {
      method: "GET",
      path: "/enroll/workspace",
      access: desk,
      async handler(context: Context) {
        queryKeys(context, ["memberId", "leadId"]);
        const body: Record<string, unknown> = {};
        const unavailable: string[] = [];
        for (const feed of feeds) {
          body[feed.key] = null;
          const id = feed.id ? feed.id(context, body) : null;
          if (feed.id && id === null) continue;
          if (!mayRead(context, feed.route)) {
            if (feed.required) forbidden();
            continue;
          }
          try {
            body[feed.key] = await runFeed(context, feed, id);
          } catch (error) {
            if (feed.required) throw error;
            unavailable.push(feed.key);
          }
        }
        return { ...body, unavailable };
      },
    },
  ];
}
