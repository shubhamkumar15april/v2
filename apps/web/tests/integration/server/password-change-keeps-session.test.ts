// Owner decision (docs/audit/FINDINGS.md, 2026-12-22): a password change revokes every existing session (AC-028),
// signs out the other provider sessions, and keeps this browser signed in on a fresh session.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/services/audit", () => ({
  audit: vi.fn(async () => undefined),
  accountActor: vi.fn(async () => null),
}));
const signOut = vi.hoisted(() => vi.fn(async () => ({ error: null })));
vi.mock("@/server/platform/supabase-auth", () => ({
  passwordClient: () => ({
    signInWithPassword: vi.fn(async () => ({ data: { user: { id: "auth_1" } }, error: null })),
    signOut: vi.fn(async () => ({ error: null })),
  }),
  authAdmin: () => ({ updateUserById: vi.fn(async () => ({ data: {}, error: null })) }),
  authClient: () => ({ signOut }),
}));
vi.mock("@/server/features/identity/credentials", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/features/identity/credentials")>()),
  throttle: vi.fn(async () => undefined),
}));

import { makeContext } from "@/server/api/context";
import { authRoutes } from "@/server/features/identity/routes";

describe("POST /auth/change-password", () => {
  const originalSecret = process.env.FORGE_APP_SECRET;
  beforeEach(() => {
    process.env.FORGE_APP_SECRET = Buffer.alloc(32, 7).toString("base64url");
    signOut.mockClear();
  });
  afterEach(() => {
    if (originalSecret === undefined) delete process.env.FORGE_APP_SECRET;
    else process.env.FORGE_APP_SECRET = originalSecret;
  });

  it("revokes every session and issues this browser a fresh one", async () => {
    const calls: Array<{ text: string; values: unknown[] }> = [];
    const db = {
      one: vi.fn(async (text: string, values: unknown[]) => {
        calls.push({ text, values });
        if (text.includes("SELECT b.id FROM forge.branches")) return { id: "br_1" };
        if (text.includes("locked_until>now()")) return null;
        if (text.startsWith("SELECT * FROM forge.users"))
          return {
            id: "usr_1",
            email: "mira@example.test",
            display_name: "Mira",
            role: "manager",
            must_change_password: false,
          };
        return { id: "x" };
      }),
      rows: vi.fn(async (text: string, values: unknown[]) => {
        calls.push({ text, values });
        return [];
      }),
      transaction: async <T>(fn: () => Promise<T>) => fn(),
    };
    const request = new NextRequest("http://localhost/api/v1/auth/change-password", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ currentPassword: "old password here", newPassword: "Correct-Horse-Battery-9" }),
    });
    const context = makeContext(request, db as never, {});
    context.session = {
      id: "ses_this",
      userId: "usr_1",
      role: "manager",
      email: "m@example.test",
      displayName: "Mira",
      authUserId: "auth_1",
      authSessionId: "11111111-1111-4111-8111-111111111111",
      branchId: "br_1",
    } as never;
    const route = authRoutes.find((r) => r.method === "POST" && r.path === "/auth/change-password")!;
    const result = await route.handler(context);

    expect(result).toMatchObject({ changed: true });
    const revoke = calls.find((c) => c.text.includes("UPDATE forge.sessions"))!;
    expect(revoke.text).not.toContain("id<>");
    expect(revoke.values).toEqual(["usr_1", "password_changed"]);
    expect(signOut).toHaveBeenCalledWith({ scope: "others" });
    const inserted = calls.find((c) => c.text.startsWith('INSERT INTO forge."sessions"'))!;
    expect(inserted.values).toContain("11111111-1111-4111-8111-111111111111");
    const cookies = context.finalize(new Response(null)).headers.getSetCookie();
    const session = cookies.find((c) => c.startsWith("forge_session="))!;
    expect(session).toMatch(/^forge_session=[\w-]{43};/);
  });
});
