import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { signInMock, deleteUserMock, deleteBioMock, auditMock, withDatabaseMock } = vi.hoisted(() => ({
  signInMock: vi.fn(async ({ password }: { password: string }) => {
    if (password === "CorrectOwnerPassword123!") {
      return { data: { user: { id: "auth_owner_1" }, session: { access_token: "tok" } }, error: null };
    }
    return { data: { user: null, session: null }, error: { status: 400, message: "Invalid login credentials" } };
  }),
  deleteUserMock: vi.fn(async () => ({ data: {}, error: null })),
  deleteBioMock: vi.fn(async () => undefined),
  auditMock: vi.fn(async () => undefined),
  withDatabaseMock: vi.fn(async () => {
    throw new Error("DB should not be hit when pre-flight blocks request");
  }),
}));

vi.mock("@/server/platform/supabase-auth", () => ({
  passwordClient: () => ({
    signInWithPassword: signInMock,
    signOut: vi.fn(async () => ({ error: null })),
  }),
  authAdmin: () => ({
    deleteUser: deleteUserMock,
  }),
  authClient: vi.fn(),
  verifiedAuthClaims: vi.fn(),
}));

vi.mock("@/server/services/door-access", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/services/door-access")>();
  return {
    ...actual,
    syncMemberDoorAccess: vi.fn(async () => undefined),
    removeDoorUsers: deleteBioMock,
  };
});

vi.mock("@/server/services/audit", () => ({
  audit: auditMock,
}));

vi.mock("@/server/services/branches", async () => ({
  branch: vi.fn(async () => ({
    id: "br_flagship",
    name: "Forge Flagship",
    timeZone: "Asia/Kolkata",
    currency: "INR",
    defaultCountryCode: "+91",
    financialYearStartMonth: 4,
    isDefault: true,
    version: 1,
  })),
  branchProjection: "b.id,b.name",
  defaultPolicies: {},
}));

vi.mock("@/server/platform/postgres", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/platform/postgres")>();
  return {
    ...actual,
    withDatabase: withDatabaseMock,
  };
});

import { makeContext } from "@/server/api/context";
import { dispatch } from "@/server/api/dispatch";
import { identifier, json } from "@/server/api/input";
import { clearBurstThrottle } from "@/server/features/identity/credentials";
import { validateCsrfRequest } from "@/server/features/identity/session";
import { memberPrivacyRoutes } from "@/server/features/member-privacy";
import { memberRoutes } from "@/server/features/members";
import { signature } from "@/server/platform/crypto";

function memberRoute(method: string, path: string) {
  const route = [...memberRoutes, ...memberPrivacyRoutes].find((r) => r.method === method && r.path === path);
  if (!route) throw new Error(`Missing route ${method} ${path}`);
  return route;
}

function makeFakeMemberDb(
  overrides: Partial<{
    legalHold: boolean;
    memberships: number;
    invoices: number;
    payments: number;
    attendance: number;
    mfaEnabled: boolean;
  }> = {},
) {
  const executedSql: string[] = [];
  const db = {
    one: vi.fn(async (sql: string) => {
      executedSql.push(sql);
      if (sql.includes("FROM forge.auth_throttles")) return { attempts: 1 };
      if (sql.includes("SELECT id, mfa_enabled FROM forge.users")) {
        return { id: "usr_owner_1", mfa_enabled: overrides.mfaEnabled ?? false };
      }
      if (sql.includes("FROM forge.members m WHERE m.id=$1")) {
        return {
          id: "mem_target_1",
          branchId: "br_flagship",
          memberCode: "M-000101",
          firstName: "Aarav",
          lastName: "Mistake",
          phone: "+919999988888",
          email: "aarav@example.com",
          notes: null,
          status: "active",
          version: 3,
          createdAt: new Date(),
          allowDuplicatePhone: false,
          duplicatePhoneReason: null,
        };
      }
      if (sql.includes('AS "hasLegalHold"')) {
        return {
          hasLegalHold: overrides.legalHold ?? false,
          activeMembershipCount: overrides.memberships ?? 0,
          membershipCount: overrides.memberships ?? 0,
          nonVoidInvoiceCount: overrides.invoices ?? 0,
          invoiceCount: overrides.invoices ?? 0,
          outstandingMinor: 0,
          paymentCount: overrides.payments ?? 0,
          refundCount: 0,
          attendanceCount: overrides.attendance ?? 0,
          biometricMappingCount: 1,
          hasLinkedPortalAccount: true,
          ownerMfaEnabled: overrides.mfaEnabled ?? false,
        };
      }
      return undefined;
    }),
    rows: vi.fn(async (sql: string) => {
      executedSql.push(sql);
      if (sql.includes("FROM forge.biometric_member_mappings WHERE branch_id=$1 AND member_id=$2")) {
        return [{ deviceSerial: "ZK-101", externalUserId: "101" }];
      }
      if (sql.includes("SELECT id, auth_user_id FROM forge.users WHERE member_id=$1")) {
        return [{ id: "usr_portal_1", auth_user_id: "auth_portal_1" }];
      }
      if (sql.includes("FROM forge.auth_erasure_tasks WHERE member_id=$1")) {
        return [{ auth_user_id: "auth_portal_1" }];
      }
      return [];
    }),
    transaction: vi.fn(async <T>(fn: () => Promise<T>) => fn()),
    copy: vi.fn(),
  };
  return { db, executedSql };
}

function makeOwnerContext(
  method: string,
  url: string,
  db: unknown,
  body?: unknown,
  opts: { role?: "owner" | "manager" | "reception"; ifMatch?: string; id?: string } = {},
) {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (opts.ifMatch) headers["if-match"] = opts.ifMatch;
  const req = new NextRequest(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const ctx = makeContext(req, db as never, { id: opts.id ?? "mem_target_1" });
  ctx.session = {
    id: "sess_1",
    userId: "usr_owner_1",
    role: opts.role ?? "owner",
    branchId: "br_flagship",
    branchName: "Forge Flagship",
    branchCurrency: "INR",
    branchTimeZone: "Asia/Kolkata",
    branchClosed: false,
    displayName: "Owner",
    email: "owner@forge.local",
    mustChangePassword: false,
    memberId: null,
    trainerId: null,
    authUserId: "auth_owner_1",
    authSessionId: "asess_1",
    expiresAt: new Date(Date.now() + 3600_000),
  };
  return ctx;
}

describe("Security penetration, DDoS, CSRF & verified member deletion suite", () => {
  const originalSecret = process.env.FORGE_APP_SECRET;
  const originalTrustProxy = process.env.FORGE_TRUST_PROXY;

  beforeEach(() => {
    process.env.FORGE_APP_SECRET = Buffer.alloc(32, 7).toString("base64url");
    delete process.env.FORGE_TRUST_PROXY;
    clearBurstThrottle();
    vi.clearAllMocks();
  });

  afterEach(() => {
    if (originalSecret === undefined) delete process.env.FORGE_APP_SECRET;
    else process.env.FORGE_APP_SECRET = originalSecret;
    if (originalTrustProxy === undefined) delete process.env.FORGE_TRUST_PROXY;
    else process.env.FORGE_TRUST_PROXY = originalTrustProxy;
    clearBurstThrottle();
  });

  it("blocks SQLi control characters, oversized JSON (>256KB), and deeply nested JSON bombs", async () => {
    expect(() => identifier("mem_123'; DROP TABLE forge.members--", "id")).toThrow(/Invalid id identifier format/i);
    expect(() => identifier("a\0b", "id")).toThrow(/must be at most|Invalid/i);
    expect(identifier("mem_abc123-XYZ", "id")).toBe("mem_abc123-XYZ");

    const huge = JSON.stringify({ pad: "x".repeat(270_000) });
    const hugeReq = new NextRequest("https://forge.example/api/v1/members", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: huge,
    });
    await expect(json(makeContext(hugeReq, {} as never, {}))).rejects.toMatchObject({
      status: 413,
      code: "payload-too-large",
    });

    let nested: Record<string, unknown> = { leaf: 1 };
    for (let i = 0; i < 20; i += 1) {
      nested = { child: nested };
    }
    const bombReq = new NextRequest("https://forge.example/api/v1/members", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(nested),
    });
    await expect(json(makeContext(bombReq, {} as never, {}))).rejects.toMatchObject({
      status: 422,
      code: "validation-error",
    });
  });

  it("rejects CSRF Host/Origin spoofing and cross-site requests", () => {
    const rawCookie = "a".repeat(43);
    const csrf = signature(`csrf:${rawCookie}`);

    const spoofReq = new NextRequest("https://forge.example/api/v1/members", {
      method: "POST",
      headers: {
        host: "evil.attacker",
        origin: "https://evil.attacker",
        "x-csrf-token": csrf,
        cookie: `forge_csrf=${rawCookie}`,
      },
    });
    expect(() => validateCsrfRequest(spoofReq)).toThrow(/security token/i);

    const crossSiteReq = new NextRequest("https://forge.example/api/v1/members", {
      method: "POST",
      headers: {
        origin: "https://forge.example",
        "sec-fetch-site": "cross-site",
        "x-csrf-token": csrf,
        cookie: `forge_csrf=${rawCookie}`,
      },
    });
    expect(() => validateCsrfRequest(crossSiteReq)).toThrow(/security token/i);
  });

  it("accepts the loopback alias a local browser used, and nothing else", () => {
    const rawCookie = "b".repeat(43);
    const csrf = signature(`csrf:${rawCookie}`);
    const post = (url: string, host: string, origin: string) =>
      new NextRequest(url, {
        method: "POST",
        headers: { host, origin, "x-csrf-token": csrf, cookie: `forge_csrf=${rawCookie}` },
      });

    // `next start -H 127.0.0.1` sees itself as localhost; the browser is on 127.0.0.1 (the CI setup).
    expect(
      validateCsrfRequest(post("http://localhost:3005/api/v1/setup", "127.0.0.1:3005", "http://127.0.0.1:3005")),
    ).toBe(csrf);
    // Different port, a public Host, or a public server origin get no exception.
    expect(() =>
      validateCsrfRequest(post("http://localhost:3005/api/v1/setup", "127.0.0.1:4000", "http://127.0.0.1:4000")),
    ).toThrow(/security token/i);
    expect(() =>
      validateCsrfRequest(
        post("http://localhost:3005/api/v1/setup", "rebind.attacker:3005", "http://rebind.attacker:3005"),
      ),
    ).toThrow(/security token/i);
    expect(() =>
      validateCsrfRequest(post("https://forge.example/api/v1/setup", "127.0.0.1", "http://127.0.0.1")),
    ).toThrow(/security token/i);
    // The double-submit token is still required.
    const noToken = new NextRequest("http://localhost:3005/api/v1/setup", {
      method: "POST",
      headers: { host: "127.0.0.1:3005", origin: "http://127.0.0.1:3005", cookie: `forge_csrf=${rawCookie}` },
    });
    expect(() => validateCsrfRequest(noToken)).toThrow(/security token/i);
  });

  it("stops DDoS floods and invalid SQLi path params in dispatch BEFORE acquiring Postgres connections", async () => {
    const sqliRes = await dispatch(new NextRequest("https://forge.example/api/v1/members/1';DROP%20TABLE%20users--"));
    expect(sqliRes.status).toBe(400);
    expect(withDatabaseMock).not.toHaveBeenCalled();

    const overrideRes = await dispatch(
      new NextRequest("https://forge.example/api/v1/auth/login", {
        method: "POST",
        headers: { "x-http-method-override": "DELETE" },
      }),
    );
    expect(overrideRes.status).toBe(400);
    expect(withDatabaseMock).not.toHaveBeenCalled();

    // Flood public /auth/login past the 30/min pre-DB burst cap (will fail CSRF 403 first, still increments or rate-limits? Let's flood GET /plans instead for read burst or /auth/login before CSRF!)
    // Since burstThrottle runs BEFORE CSRF, 30 calls from the same IP hit 429 on #31 with Retry-After and zero DB hits.
    for (let i = 0; i < 30; i += 1) {
      await dispatch(new NextRequest("https://forge.example/api/v1/auth/login", { method: "POST" }));
    }
    const blocked = await dispatch(new NextRequest("https://forge.example/api/v1/auth/login", { method: "POST" }));
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBeTruthy();
    expect(withDatabaseMock).not.toHaveBeenCalled();
  });

  it("enforces owner role, If-Match, confirmation text, step-up password, and ledger/legal-hold blockers on DELETE /members/{id}", async () => {
    const delRoute = memberRoute("DELETE", "/members/{id}");
    expect(delRoute.access).toEqual(["owner"]);

    const { db } = makeFakeMemberDb();

    // Missing If-Match -> 428
    await expect(
      delRoute.handler(
        makeOwnerContext("DELETE", "https://forge.example/api/v1/members/mem_target_1", db, {
          reason: "Duplicate accidental test profile",
          confirmationText: "DELETE M-000101",
          currentPassword: "CorrectOwnerPassword123!",
        }),
      ),
    ).rejects.toMatchObject({ status: 428, code: "precondition-required" });

    // Wrong Owner password -> 403 invalid-credentials
    await expect(
      delRoute.handler(
        makeOwnerContext(
          "DELETE",
          "https://forge.example/api/v1/members/mem_target_1",
          db,
          {
            reason: "Duplicate accidental test profile",
            confirmationText: "DELETE M-000101",
            currentPassword: "WrongPassword!",
          },
          { ifMatch: '"3"' },
        ),
      ),
    ).rejects.toMatchObject({ status: 403, code: "invalid-credentials" });

    // Missing MFA code when Owner MFA is enabled -> 403 mfa-step-up-required
    const { db: mfaDb } = makeFakeMemberDb({ mfaEnabled: true });
    await expect(
      delRoute.handler(
        makeOwnerContext(
          "DELETE",
          "https://forge.example/api/v1/members/mem_target_1",
          mfaDb,
          {
            reason: "Duplicate accidental test profile",
            confirmationText: "DELETE M-000101",
            currentPassword: "CorrectOwnerPassword123!",
          },
          { ifMatch: '"3"' },
        ),
      ),
    ).rejects.toMatchObject({ status: 403, code: "mfa-step-up-required" });

    // Ledger history (invoices > 0) -> 409 member-has-ledger-history
    const { db: ledgerDb } = makeFakeMemberDb({ invoices: 1 });
    await expect(
      delRoute.handler(
        makeOwnerContext(
          "DELETE",
          "https://forge.example/api/v1/members/mem_target_1",
          ledgerDb,
          {
            reason: "Duplicate accidental test profile",
            confirmationText: "DELETE M-000101",
            currentPassword: "CorrectOwnerPassword123!",
          },
          { ifMatch: '"3"' },
        ),
      ),
    ).rejects.toMatchObject({ status: 409, code: "member-has-ledger-history" });

    // Legal hold -> 409 legal-hold-active
    const { db: holdDb } = makeFakeMemberDb({ legalHold: true });
    await expect(
      delRoute.handler(
        makeOwnerContext(
          "DELETE",
          "https://forge.example/api/v1/members/mem_target_1",
          holdDb,
          {
            reason: "Duplicate accidental test profile",
            confirmationText: "DELETE M-000101",
            currentPassword: "CorrectOwnerPassword123!",
          },
          { ifMatch: '"3"' },
        ),
      ),
    ).rejects.toMatchObject({ status: 409, code: "legal-hold-active" });
  });

  it("permanently deletes verified clean member, writes tombstone + audit, and cleans portal auth & biometrics", async () => {
    const checkRoute = memberRoute("GET", "/members/{id}/delete-check");
    const delRoute = memberRoute("DELETE", "/members/{id}");
    const { db, executedSql } = makeFakeMemberDb();

    const checkRes = await checkRoute.handler(
      makeOwnerContext("GET", "https://forge.example/api/v1/members/mem_target_1/delete-check", db),
    );
    expect(checkRes).toMatchObject({
      eligibleForHardDelete: true,
      hasLegalHold: false,
      blockers: [],
    });

    const delRes = await delRoute.handler(
      makeOwnerContext(
        "DELETE",
        "https://forge.example/api/v1/members/mem_target_1",
        db,
        {
          reason: "Created twice by reception during onboarding",
          confirmationText: "DELETE M-000101",
          currentPassword: "CorrectOwnerPassword123!",
        },
        { ifMatch: '"3"' },
      ),
    );

    expect(delRes).toEqual({ id: "mem_target_1", memberCode: "M-000101", deleted: true });
    expect(executedSql.some((s) => s.includes('INSERT INTO forge."privacy_action_tombstones"'))).toBe(true);
    expect(executedSql.some((s) => s.includes("DELETE FROM forge.members WHERE id=$1 AND branch_id=$2"))).toBe(true);
    expect(auditMock).toHaveBeenCalledWith(
      expect.anything(),
      "member.deleted",
      "member",
      "mem_target_1",
      expect.objectContaining({ memberCode: "M-000101" }),
    );
    expect(deleteUserMock).toHaveBeenCalledWith("auth_portal_1");
    expect(deleteBioMock).toHaveBeenCalledWith(expect.anything(), [{ deviceSerial: "ZK-101", externalUserId: "101" }]);
  });
});
