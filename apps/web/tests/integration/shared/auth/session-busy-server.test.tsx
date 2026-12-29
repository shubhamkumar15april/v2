// @vitest-environment jsdom
import React from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sessionAnswer } from "../../../support/session-start";
import { SessionProvider, useSession } from "@/shared/auth/session-context";

const wrapper = ({ children }: { children: React.ReactNode }) => <SessionProvider>{children}</SessionProvider>;
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
const busy = (status: number, seconds: string) => json({ status, detail: "Busy." }, status, { "Retry-After": seconds });

describe("a busy or silent server", () => {
  const originalEnv = process.env.NEXT_PUBLIC_FORGE_MODE;
  let calls: string[];
  let refusals: Response[];
  let session: () => Promise<Response>;
  const signedIn = {
    authenticated: true,
    user: { id: "usr_1", displayName: "Owner", role: "owner", permissions: [] },
    branchId: "br_1",
    csrfToken: "csrf",
    expiresAt: null,
    mustChangePassword: false,
  };

  beforeEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = "server";
    window.sessionStorage.clear();
    window.localStorage.clear();
    calls = [];
    refusals = [];
    session = async () => json(signedIn);
    vi.spyOn(Math, "random").mockReturnValue(0);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : String(input), "http://localhost");
        if (url.pathname === "/api/v1/session") {
          const answer = await session();
          const start = answer.ok ? sessionAnswer(`${url.pathname}${url.search}`, () => signedIn, {}) : null;
          return start && (await answer.clone().json()).authenticated ? json(start) : answer;
        }
        if (url.pathname === "/api/v1/branches") return json({ currentBranchId: "br_1", items: [] });
        calls.push(`${init?.method ?? "GET"} ${url.pathname}`);
        return refusals.shift() ?? json({ items: [] });
      }),
    );
  });
  afterEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = originalEnv;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function open() {
    const hook = renderHook(() => useSession(), { wrapper });
    await waitFor(() => expect(hook.result.current.authenticated).toBe(true));
    return hook.result;
  }

  it("asks once more for a read when the server says it will be free in a moment", async () => {
    const app = await open();
    refusals = [busy(503, "0")];
    expect((await app.current.apiFetch("/api/v1/leads")).data).toEqual({ items: [] });
    expect(calls).toEqual(["GET /api/v1/leads", "GET /api/v1/leads"]);

    refusals = [busy(429, "0"), busy(429, "0")];
    await expect(app.current.apiFetch("/api/v1/plans")).rejects.toMatchObject({ status: 429 });
    expect(calls).toHaveLength(4);
  });

  it("reports a long wait at once, and never repeats a write", async () => {
    const app = await open();
    refusals = [busy(429, "60")];
    await expect(app.current.apiFetch("/api/v1/leads")).rejects.toMatchObject({ status: 429 });
    refusals = [busy(503, "0")];
    await expect(app.current.apiFetch("/api/v1/leads", { method: "POST", body: {} })).rejects.toMatchObject({
      status: 503,
    });
    expect(calls).toEqual(["GET /api/v1/leads", "POST /api/v1/leads"]);
  });

  it("keeps the person signed in when checking the session fails, and signs out when the server says so", async () => {
    const app = await open();
    session = async () => busy(503, "60");
    await act(() => app.current.refreshSession());
    expect(app.current.authenticated).toBe(true);
    session = async () => Promise.reject(new TypeError("Failed to fetch"));
    await act(() => app.current.refreshSession());
    expect(app.current.authenticated).toBe(true);

    session = async () => json({ ...signedIn, authenticated: false, user: null });
    await act(() => app.current.refreshSession());
    expect(app.current.authenticated).toBe(false);
  });
});
