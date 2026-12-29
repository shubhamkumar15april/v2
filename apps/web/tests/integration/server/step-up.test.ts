// Sensitive actions ask for the signed-in person's password again, and guessing it there is counted like guessing it on
// the sign-in page: the fifth wrong answer locks the account and ends the session (docs/architecture/security.md).
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const provider = vi.hoisted(() => ({
  signIn: vi.fn<(input: { email: string; password: string }) => Promise<unknown>>(),
}));
vi.mock("@/server/platform/supabase-auth", () => ({
  passwordClient: () => ({ signInWithPassword: provider.signIn, signOut: async () => ({ error: null }) }),
  authAdmin: () => {
    throw new Error("The account provider must not change anything before the re-check passes.");
  },
  authClient: () => ({ signOut: async () => ({ error: null }) }),
}));

import { makeContext } from "@/server/api/context";
import { Problem } from "@/server/domain/problem";
import { routes } from "@/server/api/registry";
import { verifyStepUp } from "@/server/features/identity/mfa";

const right = { data: { user: { id: "auth_1" } }, error: null };
const wrong = { data: { user: null }, error: { status: 400, message: "Invalid login credentials" } };

/** A user row that counts wrong answers the way `recordFailedLogin` asks the database to. */
function account(count = 0) {
  const state = { count, locked: false, revoked: null as unknown, audits: [] as unknown[][] };
  const run = (text: string, values: unknown[]) => {
    if (text.includes("failed_login_count=CASE")) {
      if (state.count >= 4) Object.assign(state, { count: 0, locked: true });
      else state.count += 1;
    }
    if (text.includes("SET failed_login_count=0")) state.count = 0;
    if (values.includes("step_up_locked")) state.revoked = values[0];
    if (text.includes("audit_events") && text.startsWith("INSERT")) state.audits.push(values);
  };
  const db = {
    one: async (text: string, values: unknown[] = []) => {
      run(text, values);
      if (text.includes("locked_until>now()")) return state.locked ? { one: 1 } : null;
      if (text.includes("forge.auth_throttles")) return { count: 1 };
      return { id: "usr_1", mfa_enabled: false, version: 1 };
    },
    rows: async (text: string, values: unknown[] = []) => {
      run(text, values);
      return [];
    },
    transaction: async <T>(fn: () => Promise<T>) => fn(),
  };
  return { state, db };
}

function contextFor(db: unknown, role: string, method = "POST", path = "/x", body: unknown = {}, params = {}) {
  const request = new NextRequest(`http://localhost/api/v1${path}`, {
    method,
    headers: { "content-type": "application/json", "if-match": '"1"' },
    body: JSON.stringify(body),
  });
  const context = makeContext(request, db as never, params);
  context.session = {
    id: "ses_1",
    userId: "usr_1",
    role,
    branchId: "br_1",
    email: "m@example.test",
    displayName: "Mira",
    authUserId: "auth_1",
    authSessionId: "auth_s1",
  } as never;
  return context;
}

async function problem(run: Promise<unknown>) {
  const error = await run.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(Problem);
  const { status, code, message } = error as Problem;
  return { status, code, message };
}

describe("password re-check", () => {
  beforeEach(() => {
    vi.stubEnv("FORGE_APP_SECRET", "q5h2k9cX1wQe7m0Yb3Zt8LrNfVu4jSaPdGo6iHlKyEw");
    provider.signIn.mockReset();
  });

  it("counts a wrong password, and the fifth locks the account and ends the session", async () => {
    provider.signIn.mockResolvedValue(wrong);
    const { state, db } = account();
    for (let attempt = 1; attempt <= 5; attempt++) {
      const context = contextFor(db, "manager");
      expect(await problem(verifyStepUp(context, { currentPassword: "guess" }, "user.create"))).toEqual({
        status: 403,
        code: "invalid-credentials",
        message: "Password verification failed.",
      });
      const cleared = context.finalize(new Response(null)).headers.getSetCookie();
      expect(cleared.some((c) => c.startsWith("forge_session=;"))).toBe(attempt === 5);
      expect(state.revoked).toBe(attempt === 5 ? "ses_1" : null);
    }
    expect(state.audits).toHaveLength(5);
    expect(state.audits.every((a) => a.includes("auth.step_up_failed"))).toBe(true);
  });

  it("counts wrong answers on the change-password form in the same way", async () => {
    provider.signIn.mockResolvedValue(wrong);
    const { state, db } = account(3);
    const route = routes.find((r) => r.path === "/auth/change-password")!;
    const body = { currentPassword: "guess", newPassword: "Correct-Horse-Battery-9" };
    const change = () => problem(route.handler(contextFor(db, "reception", "POST", "/auth/change-password", body)));
    expect(await change()).toMatchObject({ status: 403, message: "Current password is incorrect." });
    expect(state).toMatchObject({ count: 4, revoked: null });
    await change();
    expect(state).toMatchObject({ locked: true, revoked: "ses_1" });
    expect(await change()).toMatchObject({ status: 429, code: "rate-limit-exceeded" });
    expect(provider.signIn).toHaveBeenCalledTimes(2);
  });

  it("asks nobody while the account is locked, even with the right password", async () => {
    provider.signIn.mockResolvedValue(right);
    const { state, db } = account();
    state.locked = true;
    const context = contextFor(db, "owner");
    expect(await problem(verifyStepUp(context, { currentPassword: "right" }, "user.create"))).toEqual({
      status: 429,
      code: "rate-limit-exceeded",
      message: "Too many incorrect attempts. Try again in 15 minutes.",
    });
    expect(context.headers.get("Retry-After")).toBe("900");
    expect(provider.signIn).not.toHaveBeenCalled();
  });

  it("clears the count after a right answer", async () => {
    provider.signIn.mockResolvedValue(right);
    const { state, db } = account(3);
    await verifyStepUp(contextFor(db, "owner"), { currentPassword: "right" }, "user.create");
    expect(state.count).toBe(0);
  });

  it.each([
    ["the provider is down", { data: { user: null }, error: { status: 503, message: "down" } }],
    ["the provider is busy", { data: { user: null }, error: { status: 429, message: "slow down" } }],
    ["the network failed", { data: { user: null }, error: { message: "fetch failed" } }],
  ])("does not count the attempt when %s", async (_, answer) => {
    provider.signIn.mockResolvedValue(answer);
    const { state, db } = account(4);
    const refused = await problem(verifyStepUp(contextFor(db, "owner"), { currentPassword: "right" }, "user.create"));
    expect(refused).toMatchObject({ status: 503, code: "auth-unavailable" });
    expect(state).toMatchObject({ count: 4, locked: false, revoked: null });
  });
});

describe("actions that need the re-check", () => {
  beforeEach(() => {
    vi.stubEnv("FORGE_APP_SECRET", "q5h2k9cX1wQe7m0Yb3Zt8LrNfVu4jSaPdGo6iHlKyEw");
    provider.signIn.mockReset();
  });

  const actions: Array<[string, Record<string, unknown>]> = [
    ["POST /auth/mfa/setup", {}],
    ["POST /auth/mfa/disable", {}],
    ["POST /auth/mfa/recovery-codes", {}],
    ["POST /users", { email: "desk@example.com", displayName: "Desk", role: "reception" }],
    ["PATCH /users/{id}", { role: "trainer" }],
    ["PUT /users/{id}/branches", { branchIds: ["br_1"] }],
    ["POST /users/{id}/reset-password", {}],
    ["POST /users/{id}/mfa-reset", {}],
    ["PUT /integrations/biometrics", { baseUrl: "https://idms.example.com", apiKey: "Kx9mQ2vL7pZr4TbW" }],
  ];

  it.each(actions)("%s refuses without the password, and with a wrong one", async (op, body) => {
    const [method, path] = op.split(" ") as [string, string];
    const route = routes.find((r) => r.method === method && r.path === path)!;
    provider.signIn.mockResolvedValue(wrong);
    const { state, db } = account();
    const call = (extra: object) =>
      problem(route.handler(contextFor(db, "owner", method, path, { ...body, ...extra }, { id: "usr_2" })));
    expect(await call({})).toMatchObject({ status: 403, code: "step-up-required" });
    expect(provider.signIn).not.toHaveBeenCalled();
    expect(await call({ currentPassword: "guess" })).toMatchObject({ status: 403, code: "invalid-credentials" });
    expect(state.count).toBe(1);
  });
});

describe("POST /auth/logout", () => {
  it("leaves an audit row with the sign-out", async () => {
    vi.stubEnv("FORGE_APP_SECRET", "q5h2k9cX1wQe7m0Yb3Zt8LrNfVu4jSaPdGo6iHlKyEw");
    const { state, db } = account();
    await routes.find((r) => r.path === "/auth/logout")!.handler(contextFor(db, "reception"));
    expect(state.audits.some((a) => a.includes("auth.logout"))).toBe(true);
  });
});
