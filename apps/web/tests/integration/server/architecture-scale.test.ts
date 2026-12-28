import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const getClaimsMock = vi.fn();

vi.mock("@supabase/ssr", () => ({
  createServerClient: vi.fn(
    (
      _url: string,
      _key: string,
      opts: { cookies: { setAll: (v: { name: string; value: string; options: { maxAge?: number } }[]) => void } },
    ) => ({
      auth: {
        getClaims: () => getClaimsMock(opts.cookies.setAll),
      },
    }),
  ),
}));

import { GET as webHealth } from "@/app/api/health/route";
import { makeContext } from "@/server/api/context";
import { verifiedAuthClaims } from "@/server/platform/supabase-auth";

describe("Architecture scalability & resilience checks", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    getClaimsMock.mockReset();
  });

  it("reports 503 degraded on /api/health when Server Mode env vars are missing and 200 ok when configured or in Demo mode", async () => {
    vi.stubEnv("NEXT_PUBLIC_FORGE_MODE", "server");
    vi.stubEnv("FORGE_DATABASE_URL", "");
    vi.stubEnv("SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "");

    const degraded = await webHealth();
    expect(degraded.status).toBe(503);
    expect(await degraded.json()).toMatchObject({ status: "degraded", mode: "server" });

    vi.stubEnv("FORGE_DATABASE_URL", "postgres://user:pass@localhost:5432/db");
    vi.stubEnv("SUPABASE_URL", "https://proj.supabase.co");
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "pk_test");
    const ready = await webHealth();
    expect(ready.status).toBe(200);
    expect(await ready.json()).toMatchObject({ status: "ok", mode: "server" });
  });

  it("coalesces concurrent verifiedAuthClaims calls and replays refreshed cookies to all callers", async () => {
    vi.stubEnv("SUPABASE_URL", "https://proj.supabase.co");
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "pk_test");

    getClaimsMock.mockImplementation(
      async (setAll: (vals: { name: string; value: string; options: { maxAge?: number } }[]) => void) => {
        await new Promise((r) => setTimeout(r, 25));
        setAll([{ name: "forge_auth", value: "refreshed_jwt_token", options: { maxAge: 3600 } }]);
        return {
          data: { claims: { sub: "auth_usr_1", session_id: "auth_sess_1" } },
          error: null,
        };
      },
    );

    const makeCtx = () => {
      const req = new NextRequest("http://127.0.0.1:3000/api/v1/overview", {
        headers: { cookie: "forge_auth=stale_jwt_value" },
      });
      return makeContext(req, {} as never, {});
    };

    const ctx1 = makeCtx();
    const ctx2 = makeCtx();
    const ctx3 = makeCtx();

    const [r1, r2, r3] = await Promise.all([
      verifiedAuthClaims(ctx1),
      verifiedAuthClaims(ctx2),
      verifiedAuthClaims(ctx3),
    ]);

    expect(getClaimsMock).toHaveBeenCalledTimes(1);
    expect(r1).toEqual({ authUserId: "auth_usr_1", authSessionId: "auth_sess_1" });
    expect(r2).toEqual(r1);
    expect(r3).toEqual(r1);

    for (const ctx of [ctx1, ctx2, ctx3]) {
      const res = ctx.finalize(new Response(null, { status: 200 }));
      expect(res.headers.get("set-cookie")).toContain("forge_auth=refreshed_jwt_token");
    }
  });

  it("lets a failed sign-in check fail only its own request, and asks again next time", async () => {
    vi.stubEnv("SUPABASE_URL", "https://proj.supabase.co");
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "pk_test");
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const request = () =>
        new NextRequest("http://127.0.0.1:3000/api/v1/overview", { headers: { cookie: "forge_auth=a" } });
      const check = () => verifiedAuthClaims(makeContext(request(), {} as never, {}));
      getClaimsMock.mockRejectedValueOnce(new Error("network"));
      await expect(check()).rejects.toThrow("network");
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(unhandled).not.toHaveBeenCalled();

      getClaimsMock.mockResolvedValue({ data: { claims: { sub: "u", session_id: "s" } }, error: null });
      expect(await check()).toEqual({ authUserId: "u", authSessionId: "s" });
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("never keeps the Supabase cookie longer than the Forge session", async () => {
    vi.stubEnv("SUPABASE_URL", "https://proj.supabase.co");
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "pk_test");
    getClaimsMock.mockImplementation(
      async (setAll: (vals: { name: string; value: string; options: { maxAge?: number } }[]) => void) => {
        setAll([
          { name: "forge_auth.0", value: "refreshed", options: { maxAge: 400 * 24 * 60 * 60 } },
          { name: "forge_auth.1", value: "", options: { maxAge: 0 } },
        ]);
        return { data: { claims: { sub: "auth_usr_1", session_id: "auth_sess_1" } }, error: null };
      },
    );
    const cookiesAfterRefresh = async (cookie: string) => {
      const request = new NextRequest("http://127.0.0.1:3000/api/v1/overview", { headers: { cookie } });
      const context = makeContext(request, {} as never, {});
      await verifiedAuthClaims(context);
      return context.finalize(new Response(null, { status: 200 })).headers.getSetCookie();
    };

    vi.stubEnv("FORGE_SESSION_ABSOLUTE_HOURS", undefined);
    const [kept, removed] = await cookiesAfterRefresh("forge_auth.0=stale; forge_auth.1=old");
    expect(kept).toContain("Max-Age=43200");
    expect(removed).toContain("Max-Age=0");

    vi.stubEnv("FORGE_SESSION_ABSOLUTE_HOURS", "2");
    const [shorter] = await cookiesAfterRefresh("forge_auth.0=stale-2");
    expect(shorter).toContain("Max-Age=7200");
  });
});
