// The signed-out session answer, through the real request path: the login and setup pages depend on `initialized`.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { state } = vi.hoisted(() => ({ state: { branches: 0, connections: 0 } }));

vi.mock("@/server/platform/capacity", () => ({
  capacityHeader: "X-Forge-Capacity",
  currentCapacity: async () => ({ level: "normal", reason: null }),
  capacityHeaderValue: () => null,
  writePaused: () => false,
  pausedDetail: () => "",
}));
vi.mock("@/server/platform/postgres", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/platform/postgres")>()),
  withDatabase: async (fn: (db: unknown) => unknown) => {
    state.connections += 1;
    return fn({
      one: async (sql: string) => (sql.includes("forge.branches") && state.branches ? { one: 1 } : null),
      rows: async () => [],
    });
  },
}));

import { dispatch } from "@/server/api/dispatch";
import { clearBurstThrottle } from "@/server/features/identity/credentials";
import { forgetSetUp } from "@/server/features/identity/setup-state";
import contract from "../../../../../packages/api-contract/openapi.json";

const probe = async () => {
  const response = await dispatch(new NextRequest("http://localhost:3000/api/v1/session"));
  expect(response.status).toBe(200);
  return (await response.json()) as Record<string, unknown>;
};

describe("GET /session when signed out", () => {
  beforeEach(() => {
    vi.stubEnv("FORGE_APP_SECRET", "q5h2k9cX1wQe7m0Yb3Zt8LrNfVu4jSaPdGo6iHlKyEw");
    clearBurstThrottle();
    forgetSetUp();
    state.branches = 0;
    state.connections = 0;
  });

  it("says setup has not run, and asks again each time until it has", async () => {
    expect(await probe()).toMatchObject({ initialized: false, authenticated: false, mfa: null });
    state.branches = 1;
    expect(await probe()).toMatchObject({ initialized: true, authenticated: false, mfa: null });
  });

  it("gives the same answer from memory, without the database, once setup is known", async () => {
    state.branches = 1;
    const first = await probe();
    const second = await probe();
    expect(state.connections).toBe(1);
    expect(second).toEqual({ ...first, csrfToken: second.csrfToken });
    expect(second.csrfToken).toEqual(expect.any(String));
  });

  it("returns every field the contract requires, on both paths", async () => {
    const required = contract.components.schemas.SessionResponseDto.required;
    state.branches = 1;
    for (const body of [await probe(), await probe()]) expect(Object.keys(body).sort()).toEqual([...required].sort());
  });
});
