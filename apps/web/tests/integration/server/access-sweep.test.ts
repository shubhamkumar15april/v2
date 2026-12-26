// Every operation in the contract, tried by everyone who may not use it, through the real request path. The list comes
// from the contract, so an operation added later is covered without touching this file (.NET: OperationAccessTests).
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { caller } = vi.hoisted(() => ({ caller: { role: null as string | null } }));

vi.mock("@/server/platform/capacity", () => ({
  capacityHeader: "X-Forge-Capacity",
  currentCapacity: async () => ({ level: "normal", reason: null }),
  capacityHeaderValue: () => null,
  writePaused: () => false,
  pausedDetail: () => "",
}));
vi.mock("@/server/platform/postgres", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/platform/postgres")>()),
  // Nothing below may get as far as a query.
  withDatabase: async (fn: (db: unknown) => unknown) => fn({}),
}));
vi.mock("@/server/features/identity/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/features/identity/session")>()),
  authenticate: async (context: { session: unknown }) => {
    context.session = caller.role && {
      id: "ses_1",
      userId: "usr_1",
      role: caller.role,
      branchId: "br_1",
      branchName: "Main",
      displayName: "Test",
      email: "t@example.test",
      expiresAt: new Date(Date.now() + 3_600_000),
      mustChangePassword: false,
      memberId: null,
      trainerId: null,
      authUserId: "auth_1",
      authSessionId: "auth_s1",
    };
  },
}));

import { dispatch } from "@/server/api/dispatch";
import { roles } from "@/server/domain/access";
import { clearBurstThrottle } from "@/server/features/identity/credentials";
import { signature } from "@/server/platform/crypto";
import contract from "../../../../../packages/api-contract/openapi.json";

type Access = "public" | "session" | { policy: string; roles: string[] };
type Operation = { "x-forge-access": Access; "x-forge-backend"?: string };

const operations = Object.entries(contract.paths as unknown as Record<string, Record<string, Operation>>).flatMap(
  ([path, methods]) =>
    Object.entries(methods)
      .filter(([method, op]) => method !== "parameters" && op["x-forge-backend"] !== "dotnet")
      .map(([method, op]) => ({
        id: `${method.toUpperCase()} ${path}`,
        method: method.toUpperCase(),
        path,
        access: op["x-forge-access"],
      })),
);

const csrfCookie = "c".repeat(43);

async function send(method: string, path: string, options: { session?: boolean; csrf?: boolean } = {}) {
  // Each call stands alone: this suite is about access, not request limits.
  clearBurstThrottle();
  const headers: Record<string, string> = { host: "localhost:3000", "content-type": "application/json" };
  const cookies = [
    ...(options.session === false ? [] : [`forge_session=${"s".repeat(43)}`]),
    ...(options.csrf === false ? [] : [`forge_csrf=${csrfCookie}`]),
  ];
  if (cookies.length) headers.cookie = cookies.join("; ");
  if (options.csrf !== false) headers["x-csrf-token"] = signature(`csrf:${csrfCookie}`);
  const url = `http://localhost:3000${path.replace(/\{[^}]+\}/g, "x")}`;
  const response = await dispatch(
    new NextRequest(url, { method, headers, ...(method === "GET" ? {} : { body: "{}" }) }),
  );
  const body = (await response.json()) as { type?: string };
  return { status: response.status, code: body.type?.split("/").pop() ?? "" };
}

describe("access to every operation in the contract", () => {
  beforeEach(() => {
    vi.stubEnv("FORGE_APP_SECRET", "q5h2k9cX1wQe7m0Yb3Zt8LrNfVu4jSaPdGo6iHlKyEw");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    caller.role = null;
  });

  it("refuses every role outside the operation's group", async () => {
    const wrong: string[] = [];
    let tried = 0;
    for (const role of roles) {
      caller.role = role;
      for (const { id, method, path, access } of operations) {
        if (typeof access === "string" || access.roles.includes(role)) continue;
        tried += 1;
        const { status, code } = await send(method, path);
        if (status !== 403 || code !== "forbidden") wrong.push(`${id} as ${role}: ${status} ${code}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(tried).toBeGreaterThan(250);
  });

  it("answers only the public operations without a working session", async () => {
    const wrong: string[] = [];
    for (const { id, method, path, access } of operations) {
      if (access === "public") continue;
      // No cookie at all, and a well-formed cookie that belongs to nobody.
      for (const session of [false, true]) {
        const { status } = await send(method, path, { session });
        if (status !== 401) wrong.push(`${id} ${session ? "made-up" : "no"} session: ${status}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it("refuses every write without the security token", async () => {
    caller.role = "owner";
    const wrong: string[] = [];
    const writes = operations.filter((o) => o.method !== "GET" && !o.path.startsWith("/api/v1/webhooks/"));
    for (const { id, method, path } of writes) {
      const { status, code } = await send(method, path, { csrf: false });
      if (status !== 403 || code !== "csrf-validation-failed") wrong.push(`${id}: ${status} ${code}`);
    }
    expect(wrong).toEqual([]);
    expect(writes.length).toBeGreaterThan(80);
  });
});
