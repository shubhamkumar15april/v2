// @vitest-environment jsdom
import React from "react";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sessionAnswer } from "../../../support/session-start";
import { SessionProvider, useSession } from "@/shared/auth/session-context";
import { SESSION_CHANNEL, pageNavigation } from "@/shared/auth/session-identity";
import { useApiRead } from "@/shared/api/use-api-read";

function wrapper({ children }: { children: React.ReactNode }) {
  return <SessionProvider>{children}</SessionProvider>;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// Architecture review AR-01: the active branch lives on the server session, shared by every tab of the browser.
describe("session changed in another tab", () => {
  const originalEnv = process.env.NEXT_PUBLIC_FORGE_MODE;
  let branchId: string;
  let userId: string;
  let reload: ReturnType<typeof vi.spyOn>;
  let replace: ReturnType<typeof vi.spyOn>;
  let otherTab: BroadcastChannel;
  let expenseStatus: number;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = "server";
    window.sessionStorage.clear();
    window.localStorage.clear();
    window.history.replaceState({}, "", "/expenses");
    branchId = "br_1";
    userId = "usr_1";
    expenseStatus = 201;
    reload = vi.spyOn(pageNavigation, "reload").mockImplementation(() => {});
    replace = vi.spyOn(pageNavigation, "replace").mockImplementation(() => {});
    otherTab = new BroadcastChannel(SESSION_CHANNEL);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(input instanceof Request ? input.url : String(input), "http://localhost");
        const start = sessionAnswer(url.pathname + url.search, () => ({
          authenticated: true,
          user: { id: userId, displayName: "Owner", role: "owner", permissions: [] },
          branchId,
          csrfToken: "csrf",
          expiresAt: null,
          mustChangePassword: false,
        }));
        if (start) return json(start);
        if (url.pathname === "/api/v1/branches") return json({ currentBranchId: branchId, items: [] });
        if (url.pathname === "/api/v1/auth/switch-branch") return json({ branchId: "br_9" });
        if (url.pathname === "/api/v1/expenses" && expenseStatus === 409) {
          return new Response(
            JSON.stringify({
              type: "https://forge.invalid/problems/branch-changed",
              status: 409,
              detail: "Your active branch was changed in another tab. Reload this page before saving.",
            }),
            { status: 409, headers: { "Content-Type": "application/problem+json" } },
          );
        }
        return json({ items: [] });
      }),
    );
  });

  afterEach(() => {
    cleanup();
    otherTab.close();
    process.env.NEXT_PUBLIC_FORGE_MODE = originalEnv;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.history.replaceState({}, "", "/");
    document.body.innerHTML = "";
  });

  function typeIntoForm() {
    const input = document.createElement("input");
    input.name = "amount";
    document.body.appendChild(input);
    input.value = "1500";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function sentHeaders(pathname: string): Headers[] {
    return vi
      .mocked(globalThis.fetch)
      .mock.calls.filter(([input]) => new URL(String(input), "http://localhost").pathname === pathname)
      .map(([, init]) => new Headers((init as RequestInit | undefined)?.headers));
  }

  async function signedIn() {
    const hook = renderHook(() => useSession(), { wrapper });
    await waitFor(() => expect(hook.result.current.branchId).toBe("br_1"));
    return hook;
  }

  it("reloads when another tab switched the branch, instead of writing into the new one", async () => {
    const { result } = await signedIn();
    branchId = "br_2";
    otherTab.postMessage("session-changed");
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    // The stale screen is left before it can show the new branch's name over the old branch's data.
    expect(result.current.branchId).toBe("br_1");
  });

  it("sends a detail page of the old branch back to its list", async () => {
    window.history.replaceState({}, "", "/members/view?id=mem_1");
    await signedIn();
    branchId = "br_2";
    otherTab.postMessage("session-changed");
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/members"));
    expect(reload).not.toHaveBeenCalled();
  });

  it("reloads when another tab signed in as someone else", async () => {
    await signedIn();
    userId = "usr_2";
    otherTab.postMessage("session-changed");
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  it("stays put when the session is unchanged", async () => {
    const { result } = await signedIn();
    const fetchMock = vi.mocked(globalThis.fetch);
    const before = fetchMock.mock.calls.length;
    otherTab.postMessage("session-changed");
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(before));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(reload).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(result.current.branchId).toBe("br_1");
  });

  it("tells the other tabs after this tab switches branch", async () => {
    const { result } = await signedIn();
    const heard = new Promise<unknown>((resolve) => {
      otherTab.onmessage = (event) => resolve(event.data);
    });
    await result.current.switchBranch("br_9");
    await expect(heard).resolves.toBe("session-changed");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  // P-1 and the open question: the server refuses stale writes, so typed input can stay on screen.
  it("sends the branch the screen was loaded for on writes, but not on auth calls", async () => {
    const { result } = await signedIn();
    await act(() => result.current.apiFetch("/api/v1/expenses", { method: "POST", body: {} }));
    expect(sentHeaders("/api/v1/expenses")[0]?.get("X-Forge-Branch")).toBe("br_1");
    await act(() => result.current.switchBranch("br_9"));
    expect(sentHeaders("/api/v1/auth/switch-branch")[0]?.has("X-Forge-Branch")).toBe(false);
  });

  it("names the branch on every read, starting with a screen's first one", async () => {
    renderHook(
      () => useApiRead("expenses", async (apiFetch) => (await apiFetch("/api/v1/expenses")).data, "Could not load."),
      { wrapper },
    );
    await waitFor(() => expect(sentHeaders("/api/v1/expenses")).toHaveLength(1));
    expect(sentHeaders("/api/v1/expenses")[0]?.get("X-Forge-Branch")).toBe("br_1");
    await waitFor(() => expect(sentHeaders("/api/v1/branches")[0]?.get("X-Forge-Branch")).toBe("br_1"));
  });

  it("reloads instead of showing data when a read is refused for another branch", async () => {
    const { result } = await signedIn();
    expenseStatus = 409;
    await expect(result.current.apiFetch("/api/v1/expenses")).rejects.toThrow();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("keeps typed input on screen under a banner instead of reloading", async () => {
    const { result } = await signedIn();
    typeIntoForm();
    branchId = "br_2";
    otherTab.postMessage("session-changed");
    await waitFor(() => expect(result.current.sessionMoved).toBe(true));
    expect(reload).not.toHaveBeenCalled();
    expect(result.current.branchId).toBe("br_1");
    // Writes keep naming the old branch, so the server refuses them.
    expenseStatus = 409;
    await expect(result.current.apiFetch("/api/v1/expenses", { method: "POST", body: {} })).rejects.toThrow();
    expect(sentHeaders("/api/v1/expenses").at(-1)?.get("X-Forge-Branch")).toBe("br_1");
    result.current.reloadAfterSessionMove();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("treats a 409 branch-changed as the session moving: reload, or the banner when input is typed", async () => {
    const { result } = await signedIn();
    expenseStatus = 409;
    await expect(result.current.apiFetch("/api/v1/expenses", { method: "POST", body: {} })).rejects.toThrow();
    expect(reload).toHaveBeenCalledTimes(1);

    typeIntoForm();
    await expect(result.current.apiFetch("/api/v1/expenses", { method: "POST", body: {} })).rejects.toThrow();
    await waitFor(() => expect(result.current.sessionMoved).toBe(true));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("forgets typed input after a successful save", async () => {
    await signedIn();
    typeIntoForm();
    const { result } = renderHook(() => useSession(), { wrapper });
    await waitFor(() => expect(result.current.branchId).toBe("br_1"));
    await act(() => result.current.apiFetch("/api/v1/expenses", { method: "POST", body: {} }));
    branchId = "br_2";
    otherTab.postMessage("session-changed");
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(result.current.sessionMoved).toBe(false);
  });
});
