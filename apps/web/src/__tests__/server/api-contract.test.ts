// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { apiPrefix } from "@/server/api/paths";
import { routes } from "@/server/api/registry";
import { createRouteMatcher } from "@/server/api/router";

describe("Next.js API operations", () => {
  it("implements each Forge OpenAPI method and path exactly once", () => {
    const document = JSON.parse(readFileSync(new URL("../../../../../packages/api-contract/openapi.json", import.meta.url), "utf8")) as {
      paths: Record<string, Record<string, unknown>>;
    };
    const verbs = new Set(["get", "post", "put", "patch", "delete"]);
    const expected = Object.entries(document.paths).flatMap(([path, endpoints]) =>
      Object.keys(endpoints).filter(method => verbs.has(method)).map(method => `${method.toUpperCase()} ${path}`));
    const operations = routes.map(({ method, path }) => `${method} ${apiPrefix}${path}`);
    expect([...operations].sort()).toEqual(expected.sort());
    expect(new Set(operations).size).toBe(operations.length);
  });

  it("keeps literal routes ahead of resource parameters and matches HEAD as GET", () => {
    const match = createRouteMatcher(routes);
    expect(match("HEAD", ["members", "deletion-requests"])?.route.path).toBe("/members/deletion-requests");
    expect(match("GET", ["members", "m_1"])?.params).toEqual({ id: "m_1" });
    expect(match("DELETE", ["members", "deletion-requests"])).toBeNull();
  });
});
