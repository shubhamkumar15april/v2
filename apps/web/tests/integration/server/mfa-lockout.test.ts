import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/services/audit", () => ({
  audit: vi.fn(async () => undefined),
  accountActor: vi.fn(async () => null),
}));
vi.mock("@/server/platform/supabase-auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/platform/supabase-auth")>()),
  authClient: () => ({
    getClaims: async () => ({ data: { claims: { sub: "auth_1", session_id: "as_1" } }, error: null }),
  }),
}));

import { makeContext } from "@/server/api/context";
import { routes } from "@/server/api/registry";

const account = { id: "usr_1", role: "owner", challenge_id: "mfc_1", secret_base32: "unused" };

/** Statements survive only when the transaction they ran in did not throw, like PostgreSQL. */
function fakeDb(attempts: number, options: { found?: boolean; recoveryOk?: boolean } = {}) {
  let committed: { sql: string; values?: unknown[] }[] = [];
  const run = async (sql: string, values?: unknown[]) => {
    committed.push({ sql, values });
    if (sql.includes("forge.auth_throttles")) return { attempts };
    if (sql.includes("FROM forge.users u")) return options.found === false ? undefined : account;
    if (sql.includes("forge.mfa_recovery_codes")) return options.recoveryOk ? { id: "rc_1" } : undefined;
    return undefined;
  };
  return {
    committed: () => committed.map((s) => s.sql).join("\n---\n"),
    one: run,
    rows: async (sql: string, values?: unknown[]) => {
      await run(sql, values);
      return [];
    },
    transaction: async (action: () => Promise<unknown>) => {
      const before = [...committed];
      try {
        return await action();
      } catch (error) {
        committed = before;
        throw error;
      }
    },
  };
}

async function challenge(db: unknown) {
  const route = routes.find((r) => r.method === "POST" && r.path === "/auth/mfa/challenge")!;
  const request = new NextRequest("http://localhost/api/v1/auth/mfa/challenge", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ challengeToken: "t".repeat(43), recoveryCode: "AAAAA-BBBBB" }),
  });
  return route.handler(makeContext(request, db as never, {}));
}

describe("MFA guessing (api-review S-01)", () => {
  beforeEach(() => {
    // A fixed test value, not a real key.
    vi.stubEnv("FORGE_APP_SECRET", "q5h2k9cX1wQe7m0Yb3Zt8LrNfVu4jSaPdGo6iHlKyEw");
  });

  it("counts a wrong code toward the account lock even though the request fails", async () => {
    const db = fakeDb(1);
    await expect(challenge(db)).rejects.toMatchObject({ status: 401 });
    expect(db.committed()).toMatch(/UPDATE forge\.users SET failed_login_count=CASE/);
    expect(db.committed()).not.toContain("SET consumed_at=now() WHERE id=$1");
  });

  it("closes the challenge for good at the fifth wrong code", async () => {
    const db = fakeDb(5);
    await expect(challenge(db)).rejects.toMatchObject({ status: 401 });
    expect(db.committed()).toContain("UPDATE forge.mfa_challenges SET consumed_at=now() WHERE id=$1");
  });

  it("does not accept a challenge while the account is locked, and records nothing for it", async () => {
    const db = fakeDb(1, { found: false });
    await expect(challenge(db)).rejects.toMatchObject({ status: 401 });
    expect(db.committed()).not.toContain("failed_login_count=CASE");
    const source = await import("node:fs").then((fs) =>
      fs.readFileSync(new URL("../../../src/server/features/identity/mfa.ts", import.meta.url), "utf8"),
    );
    expect(source).toContain("(u.locked_until IS NULL OR u.locked_until <= now())");
  });

  it("does not let the right password reset the count while MFA is on", async () => {
    const source = await import("node:fs").then((fs) =>
      fs.readFileSync(new URL("../../../src/server/features/identity/sign-in.ts", import.meta.url), "utf8"),
    );
    expect(source).toMatch(
      /if \(!current\.mfa_enabled\) \{\s*await context\.db\.rows\("UPDATE forge\.users SET failed_login_count=0/,
    );
  });
});
