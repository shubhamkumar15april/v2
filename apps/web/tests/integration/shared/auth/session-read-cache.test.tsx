// @vitest-environment jsdom
import React from "react";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionProvider, useSession } from "@/shared/auth/session-context";

function wrapper({ children }: { children: React.ReactNode }) {
  return <SessionProvider>{children}</SessionProvider>;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("apiFetch read cache", () => {
  const originalEnv = process.env.NEXT_PUBLIC_FORGE_MODE;
  let calls: string[];
  let branchId: string;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = "server";
    window.sessionStorage.clear();
    window.localStorage.clear();
    calls = [];
    branchId = "br_1";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : String(input), "http://localhost");
        const method = (init?.method ?? "GET").toUpperCase();
        const path = `${url.pathname}${url.search}`;
        if (path === "/api/v1/session") {
          return json({
            authenticated: true,
            user: { id: "usr_1", displayName: "Owner", role: "owner", permissions: [] },
            branchId,
            csrfToken: "csrf",
            expiresAt: null,
            mustChangePassword: false,
          });
        }
        if (path === "/api/v1/branches") return json({ currentBranchId: branchId, items: [] });
        calls.push(`${method} ${path}`);
        if (path === "/api/v1/leads" && method === "POST") return json({ id: "ld_1" }, 201);
        if (path === "/api/v1/leads/fail" && method === "POST")
          return json({ type: "x", status: 409, detail: "no" }, 409);
        return json({ items: [{ name: "Riya" }], n: calls.length });
      }),
    );
  });

  afterEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = originalEnv;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function signedIn() {
    const hook = renderHook(() => useSession(), { wrapper });
    await waitFor(() => expect(hook.result.current.authenticated).toBe(true));
    return hook;
  }

  it("answers a repeat read from memory, with an isolated copy", async () => {
    const { result } = await signedIn();
    const first = await result.current.apiFetch<{ items: { name: string }[] }>("/api/v1/members?q=r");
    first.data.items[0]!.name = "mutated";
    const second = await result.current.apiFetch<{ items: { name: string }[] }>("/api/v1/members?q=r");
    expect(calls).toEqual(["GET /api/v1/members?q=r"]);
    expect(second.data.items[0]!.name).toBe("Riya");
  });

  it("goes to the network again after any write, successful or failed", async () => {
    const { result } = await signedIn();
    await result.current.apiFetch("/api/v1/members");
    await result.current.apiFetch("/api/v1/leads", { method: "POST", body: {} });
    await result.current.apiFetch("/api/v1/members");
    await expect(result.current.apiFetch("/api/v1/leads/fail", { method: "POST", body: {} })).rejects.toThrow();
    await result.current.apiFetch("/api/v1/members");
    expect(calls.filter((call) => call === "GET /api/v1/members")).toHaveLength(3);
  });

  it("bypasses the cache when asked for fresh data", async () => {
    const { result } = await signedIn();
    await result.current.apiFetch("/api/v1/members");
    await result.current.apiFetch("/api/v1/members", { fresh: true });
    expect(calls).toHaveLength(2);
  });

  it("starts empty again when the branch changes", async () => {
    const { result } = await signedIn();
    await result.current.apiFetch("/api/v1/members");
    branchId = "br_2";
    await result.current.refreshSession();
    await waitFor(() => expect(result.current.branchId).toBe("br_2"));
    await result.current.apiFetch("/api/v1/members");
    expect(calls).toHaveLength(2);
  });

  it("starts empty again after sign-out", async () => {
    const { result } = await signedIn();
    await result.current.apiFetch("/api/v1/members");
    await result.current.logout({ redirect: false });
    await result.current.apiFetch("/api/v1/members");
    expect(calls.filter((call) => call === "GET /api/v1/members")).toHaveLength(2);
  });
});
