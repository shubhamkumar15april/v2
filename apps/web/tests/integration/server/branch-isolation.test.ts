// Cross-branch access (OWASP API1) for every operation with a record id in its path. The operations and bodies come from
// packages/api-contract/branch-isolation.json, which .NET runs against real PostgreSQL (BranchIsolationTests). Here the
// database is a recorder: every statement that uses the caller's id must also carry the session's branch, and the
// answer when nothing matches must be 404.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/platform/supabase-auth", () => ({
  passwordClient: () => ({
    signInWithPassword: async () => ({ data: { user: { id: "auth_1" } }, error: null }),
    signOut: async () => ({ error: null }),
  }),
  authAdmin: () => {
    throw new Error("The account provider must not be reached for another branch's record.");
  },
  authClient: () => ({ signOut: async () => ({ error: null }) }),
}));

import { makeContext, type Context } from "@/server/api/context";
import { Problem } from "@/server/domain/problem";
import { routes } from "@/server/api/registry";
import plan from "../../../../../packages/api-contract/branch-isolation.json";
import contract from "../../../../../packages/api-contract/openapi.json";

interface Case {
  op: string;
  ids: string[];
  as?: string;
  ifMatch?: boolean;
  idempotent?: boolean;
  stepUp?: boolean;
  body?: Record<string, unknown>;
}

const dotnetOnly = new Set(
  Object.entries(contract.paths as unknown as Record<string, Record<string, { "x-forge-backend"?: string }>>).flatMap(
    ([path, methods]) =>
      Object.entries(methods)
        .filter(([, op]) => op["x-forge-backend"] === "dotnet")
        .map(([method]) => `${method.toUpperCase()} ${path.replace("/api/v1", "")}`),
  ),
);
const cases = (plan.cases as Case[]).filter((c) => !dotnetOnly.has(c.op));

async function run(testCase: Case) {
  const [method, path] = testCase.op.split(" ") as [string, string];
  const route = routes.find((r) => r.method === method && r.path === path);
  if (!route) throw new Error(`${testCase.op} is not a BFF operation`);
  const names = [...path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]!);
  const params = Object.fromEntries(names.map((name, i) => [name, `other_branch_${testCase.ids[i]}`]));
  const statements: Array<{ text: string; values: unknown[] }> = [];
  const foreign = (values: unknown[]) => values.some((v) => String(v).includes("other_branch_"));
  const db = {
    one: async (text: string, values: unknown[] = []) => {
      statements.push({ text, values });
      if (foreign(values) || /locked_until>now\(\)/.test(text)) return null;
      if (text.includes("forge.auth_throttles")) return { count: 1 };
      return { id: "br_1", currency: "INR", time_zone: "Asia/Kolkata", timeZone: "Asia/Kolkata", mfa_enabled: false };
    },
    rows: async (text: string, values: unknown[] = []) => {
      statements.push({ text, values });
      return [];
    },
    transaction: async <T>(fn: () => Promise<T>) => fn(),
  };
  const body = { ...(testCase.stepUp ? { currentPassword: "right" } : {}), ...testCase.body };
  const request = new NextRequest(`http://localhost/api/v1${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(testCase.ifMatch ? { "if-match": '"1"' } : {}),
      ...(testCase.idempotent ? { "idempotency-key": "key-0000000000000001" } : {}),
    },
    ...(method === "GET" ? {} : { body: JSON.stringify(body) }),
  });
  const context: Context = makeContext(request, db as never, params);
  const role = testCase.as ?? "owner";
  context.session = {
    id: "ses_1",
    userId: "usr_1",
    role,
    branchId: "br_1",
    email: "o@example.test",
    authUserId: "auth_1",
    authSessionId: "auth_s1",
    trainerId: role === "trainer" ? "trn_1" : null,
    memberId: role === "member" ? "mem_1" : null,
  } as never;
  let answer = "";
  try {
    const result = await route.handler(context);
    answer = `answered ${result instanceof Response ? result.status : JSON.stringify(result)}`;
  } catch (error) {
    answer = error instanceof Problem ? String(error.status) : `threw ${String(error)}`;
  }
  // Audit rows, throttle counts and lock names hold the id as text; they read no record.
  const lookups = statements.filter(
    (s) => foreign(s.values) && !/audit_events|auth_throttles|pg_advisory_xact_lock/.test(s.text),
  );
  return { answer, lookups };
}

describe("another branch's record", () => {
  beforeEach(() => {
    vi.stubEnv("FORGE_APP_SECRET", "q5h2k9cX1wQe7m0Yb3Zt8LrNfVu4jSaPdGo6iHlKyEw");
  });

  it("has a case, or a reason not to, for every operation with a path parameter", () => {
    const listed = [...(plan.cases as Case[]).map((c) => c.op), ...Object.keys(plan.exempt)];
    expect(new Set(listed).size).toBe(listed.length);
    const parameterised = routes.filter((r) => r.path.includes("{")).map((r) => `${r.method} ${r.path}`);
    expect(listed.filter((op) => !dotnetOnly.has(op)).sort()).toEqual(parameterised.sort());
  });

  it.each(cases.map((c) => [c.op, c] as const))("%s answers 404", async (_, testCase) => {
    const { answer, lookups } = await run(testCase);
    expect(answer).toBe("404");
    // A member's own-record check answers 404 before any query, which is stricter still.
    for (const { text, values } of lookups) expect(values, text).toContain("br_1");
  });
});
