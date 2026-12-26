// The line between Forge's own operations and the public API, and the request limits, as the contract states them.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { Route } from "@/server/api/context";
import { apiPrefix } from "@/server/api/paths";
import { publicScopes } from "@/server/api/public-api";
import { defaultRateLimits, rateClassOf } from "@/server/api/rate-policy";
import { routes } from "@/server/api/registry";
import contract from "../../../../../packages/api-contract/openapi.json";

interface Operation {
  parameters?: { name: string; in: string }[];
  "x-forge-exposure"?: string;
  "x-forge-scope"?: string;
  "x-forge-rate-limit"?: string;
}
const documented = ({ method, path }: Route) =>
  (contract.paths as unknown as Record<string, Record<string, Operation>>)[`${apiPrefix}${path}`]?.[
    method.toLowerCase()
  ];
const name = (route: Route) => `${route.method} ${route.path}`;

describe("what the contract says about every operation", () => {
  it("is internal unless the route opens it to API keys, with the same scope", () => {
    const wrong = routes.filter((route) => {
      const op = documented(route);
      return (
        op?.["x-forge-exposure"] !== (route.publicApi ? "public" : "internal") ||
        (op["x-forge-scope"] ?? null) !== (route.publicApi?.scope ?? null)
      );
    });
    expect(wrong.map(name)).toEqual([]);
  });

  // Opening an operation is the owner's decision: it changes this list, the route, the .NET endpoint and the contract.
  it("opens only what was approved", () => {
    expect(routes.filter((route) => route.publicApi).map(name)).toEqual(["GET /api-keys/current"]);
    expect([...publicScopes.keys()]).toEqual([]);
  });

  it("never opens an operation the reception role may not use, or one anybody may call", () => {
    const wrong = routes.filter(
      ({ access, publicApi }) =>
        publicApi &&
        (access === "public" || access === "session" || (typeof access !== "string" && !access.includes("reception"))),
    );
    expect(wrong.map(name)).toEqual([]);
    const scopes = routes.flatMap((route) => route.publicApi?.scope ?? []);
    expect(scopes.filter((scope) => !publicScopes.has(scope))).toEqual([]);
  });

  it("has the same request limits", () => {
    expect(contract["x-forge-rate-limits"].defaults).toEqual(defaultRateLimits);
    const wrong = routes.filter((route) => documented(route)?.["x-forge-rate-limit"] !== rateClassOf(route));
    expect(wrong.map(name)).toEqual([]);
  });

  it("names every query parameter the operation accepts", () => {
    let checked = 0;
    const wrong = routes.flatMap((route) => {
      const [, list] = /queryKeys\)?\(context, \[([^\]]*)\]/.exec(route.handler.toString()) ?? [];
      if (list === undefined) return [];
      checked += 1;
      const accepted = [...list.matchAll(/"(\w+)"/g)].map((match) => match[1]!).sort();
      const listed = (documented(route)?.parameters ?? []).filter((p) => p.in === "query").map((p) => p.name);
      return JSON.stringify(accepted) === JSON.stringify(listed.sort())
        ? []
        : [`${name(route)}: accepts ${accepted.join()}, contract lists ${listed.join()}`];
    });
    expect(wrong).toEqual([]);
    expect(checked).toBeGreaterThan(25);
  });
});
