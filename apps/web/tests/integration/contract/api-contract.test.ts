import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { apiPrefix } from "@/server/api/paths";
import { routes } from "@/server/api/registry";
import { createRouteMatcher } from "@/server/api/router";

describe("Next.js API operations", () => {
  // Operations marked x-forge-backend: "dotnet" (new modules such as Media) are served only by the .NET API.
  it("implements each Forge OpenAPI method and path exactly once", () => {
    const document = JSON.parse(
      readFileSync(new URL("../../../../../packages/api-contract/openapi.json", import.meta.url), "utf8"),
    ) as {
      paths: Record<string, Record<string, { "x-forge-backend"?: string }>>;
    };
    const verbs = new Set(["get", "post", "put", "patch", "delete"]);
    const expected = Object.entries(document.paths).flatMap(([path, endpoints]) =>
      Object.keys(endpoints)
        .filter((method) => verbs.has(method) && endpoints[method]?.["x-forge-backend"] !== "dotnet")
        .map((method) => `${method.toUpperCase()} ${path}`),
    );
    const operations = routes.map(({ method, path }) => `${method} ${apiPrefix}${path}`);
    expect([...operations].sort()).toEqual(expected.sort());
    expect(new Set(operations).size).toBe(operations.length);
  });

  // The contract's x-forge-access is generated from the .NET ForgeAccess metadata; the BFF must enforce the same
  // rule for every operation it serves (same public surface, same role lists), so neither backend is weaker.
  it("enforces the access rule the contract documents for every operation", async () => {
    const document = JSON.parse(
      readFileSync(new URL("../../../../../packages/api-contract/openapi.json", import.meta.url), "utf8"),
    ) as {
      paths: Record<string, Record<string, { "x-forge-access"?: unknown }>>;
    };
    const { publicOperations } = await import("../../../../../tests/security/src/public-operations");
    const describe = (access: unknown) =>
      Array.isArray(access) ? [...(access as string[])].sort().join(",") : String(access);
    const documented = (access: unknown) =>
      typeof access === "string" ? access : [...((access as { roles: string[] }).roles ?? [])].sort().join(",");
    const mismatches = routes.flatMap(({ method, path, access }) => {
      const rule = document.paths[`${apiPrefix}${path}`]?.[method.toLowerCase()]?.["x-forge-access"];
      if (rule === undefined) return [`${method} ${path}: no x-forge-access in the contract`];
      return describe(access) === documented(rule)
        ? []
        : [`${method} ${path}: BFF ${describe(access)} != contract ${documented(rule)}`];
    });
    expect(mismatches).toEqual([]);
    const bffPublic = routes
      .filter((route) => route.access === "public")
      .map(({ method, path }) => `${method} ${apiPrefix}${path}`)
      .sort();
    const reviewed = publicOperations.map(({ method, path }) => `${method} ${path}`).sort();
    // Media is served only by .NET, so its webhook is the one reviewed public operation the BFF lacks.
    expect(bffPublic).toEqual(reviewed.filter((op) => !op.includes("/webhooks/media/")));
  });

  it("keeps literal routes ahead of resource parameters and matches HEAD as GET", () => {
    const match = createRouteMatcher(routes);
    expect(match("HEAD", ["members", "deletion-requests"])?.route.path).toBe("/members/deletion-requests");
    expect(match("GET", ["members", "m_1"])?.params).toEqual({ id: "m_1" });
    expect(match("DELETE", ["members", "deletion-requests"])).toBeNull();
  });
});
