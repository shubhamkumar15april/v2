// @vitest-environment jsdom
import React from "react";
import { renderHook, act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sessionAnswer } from "../../../support/session-start";
import { SessionProvider, useSession } from "@/shared/auth/session-context";

const isSessionRead = (url: string) => /\/api\/v1\/session(\?|$)/.test(url);
const sessionBody = (url: string, session: object) => {
  const { pathname, search } = new URL(url, "http://localhost");
  return JSON.stringify(sessionAnswer(pathname + search, () => session));
};

function wrapper({ children }: { children: React.ReactNode }) {
  return <SessionProvider>{children}</SessionProvider>;
}

describe("SessionProvider auth, CSRF retry, and logout lifecycle", () => {
  const originalEnv = process.env.NEXT_PUBLIC_FORGE_MODE;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = "server";
    window.sessionStorage.clear();
    window.localStorage.clear();
  });

  afterEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = originalEnv;
    vi.restoreAllMocks();
  });

  it("retries once with a fresh CSRF token when a write hits 403 csrf-validation-failed", async () => {
    let sessionCallCount = 0;
    let postCallCount = 0;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      const method = (input instanceof Request ? input.method : (init?.method ?? "GET")).toUpperCase();
      const headers = input instanceof Request ? input.headers : new Headers(init?.headers);

      if (isSessionRead(url) && method === "GET") {
        sessionCallCount += 1;
        const csrfToken = sessionCallCount === 1 ? "stale_csrf_1" : "fresh_csrf_2";
        return new Response(
          sessionBody(url, {
            authenticated: false,
            user: null,
            csrfToken,
            expiresAt: null,
            mustChangePassword: false,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.endsWith("/api/v1/auth/login") && method === "POST") {
        postCallCount += 1;
        if (headers.get("X-CSRF-TOKEN") === "stale_csrf_1") {
          return new Response(
            JSON.stringify({
              type: "https://forge.invalid/problems/csrf-validation-failed",
              title: "CSRF validation failed",
              status: 403,
              detail: "Missing or invalid X-CSRF-TOKEN.",
            }),
            { status: 403, headers: { "Content-Type": "application/problem+json" } },
          );
        }
        expect(headers.get("X-CSRF-TOKEN")).toBe("fresh_csrf_2");
        return new Response(
          JSON.stringify({
            mfaRequired: false,
            user: { id: "usr_1", displayName: "Owner", role: "owner", permissions: ["overview"] },
            mustChangePassword: false,
            csrfToken: "authed_csrf_3",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      return new Response("{}", { status: 404 });
    });

    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useSession(), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      const res = await result.current.apiFetch<{ csrfToken: string }>("/api/v1/auth/login", {
        method: "POST",
        body: { email: "owner@example.com", password: "forge owner passphrase 2026" },
      });
      expect(res.data.csrfToken).toBe("authed_csrf_3");
    });

    expect(postCallCount).toBe(2);
    expect(sessionCallCount).toBe(2);
  });

  it("asks who is signed in again at most once a minute when the user returns to the window", async () => {
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL) =>
        new Response(sessionBody(String(input), { authenticated: false, user: null, csrfToken: "c" }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const now = vi.spyOn(Date, "now");
    now.mockReturnValue(1_000_000);
    const { result } = renderHook(() => useSession(), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));
    const reads = fetchMock.mock.calls.length;

    now.mockReturnValue(1_000_000 + 59_000);
    await act(async () => void window.dispatchEvent(new Event("focus")));
    expect(fetchMock).toHaveBeenCalledTimes(reads);

    now.mockReturnValue(1_000_000 + 61_000);
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(reads + 1));
  });

  it("clears authenticated state on logout and on cross-tab logout / bfcache pageshow", async () => {
    let serverAuthed = true;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      const method = (input instanceof Request ? input.method : (init?.method ?? "GET")).toUpperCase();

      if (isSessionRead(url) && method === "GET") {
        return new Response(
          sessionBody(url, {
            authenticated: serverAuthed,
            user: serverAuthed ? { id: "usr_1", displayName: "Owner", role: "owner", permissions: ["overview"] } : null,
            csrfToken: "csrf_tok",
            expiresAt: null,
            mustChangePassword: false,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.endsWith("/api/v1/auth/logout") && method === "POST") {
        serverAuthed = false;
        return new Response(JSON.stringify({ csrfToken: "anon_csrf" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      return new Response("{}", { status: 404 });
    });

    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useSession(), { wrapper });
    await waitFor(() => expect(result.current.authenticated).toBe(true));

    await act(async () => {
      await result.current.logout({ redirect: false });
    });

    expect(result.current.authenticated).toBe(false);
    expect(window.sessionStorage.getItem("forge.auth.logged-out")).toBe("1");

    // Simulate bfcache restoration (pageshow persisted) while server session is logged out
    await act(async () => {
      const evt = new Event("pageshow") as PageTransitionEvent;
      Object.defineProperty(evt, "persisted", { value: true });
      window.dispatchEvent(evt);
    });

    await waitFor(() => expect(result.current.authenticated).toBe(false));
  });

  it("refreshes a signed-in session without showing the loading screen (keeps the page and its messages)", async () => {
    let sessionReads = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input instanceof Request ? input.url : String(input);
        if (isSessionRead(url)) {
          sessionReads += 1;
          return new Response(
            sessionBody(url, {
              authenticated: true,
              user: { id: "usr_1", displayName: "Owner", role: "owner", permissions: ["overview"] },
              csrfToken: "csrf_tok",
              expiresAt: null,
              mustChangePassword: false,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response("{}", { status: 404 });
      }),
    );

    const loadingSeen: boolean[] = [];
    const { result } = renderHook(
      () => {
        const value = useSession();
        loadingSeen.push(value.loading);
        return value;
      },
      { wrapper },
    );
    await waitFor(() => expect(result.current.authenticated).toBe(true));
    const readsBefore = sessionReads;
    loadingSeen.length = 0;

    await act(async () => {
      await result.current.refreshSession();
    });

    expect(sessionReads).toBeGreaterThan(readsBefore);
    expect(loadingSeen).not.toContain(true);
    expect(result.current.authenticated).toBe(true);
  });
});
