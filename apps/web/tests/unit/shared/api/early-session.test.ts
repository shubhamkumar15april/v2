// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createForgeApiClient } from "@/shared/api/client";
import { EARLY_SESSION_SCRIPT, LOGGED_OUT_SESSION_KEY, fetchSession, startIncludes } from "@/shared/api/early-session";

const answer = (from: string) =>
  new Response(JSON.stringify({ from }), { headers: { "Content-Type": "application/json" } });
const send = vi.fn<typeof fetch>();
const runHeadScript = () => new Function(EARLY_SESSION_SCRIPT)();
/** What the app start sends (session-context.tsx). */
const appStart = (opensHome: boolean) =>
  createForgeApiClient(() => null, "http://localhost:3000").GET("/api/v1/session", {
    params: { query: { include: startIncludes(opensHome) } },
    fetch: fetchSession,
  });

beforeEach(() => {
  send.mockReset().mockImplementation(async (input) => answer(typeof input === "string" ? "head" : "app"));
  vi.stubGlobal("fetch", send);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/");
  delete window.__forgeEarlySession;
});

describe("the session request in the page's head", () => {
  it.each([
    ["/", true],
    ["/login", true],
    ["/members", false],
  ])("is the one the app start would send on %s, so only one is sent", async (path, opensHome) => {
    window.history.replaceState(null, "", path);
    runHeadScript();
    expect((await appStart(opensHome)).data).toEqual({ from: "head" });
    expect(send).toHaveBeenCalledTimes(1);
    expect((await appStart(opensHome)).data).toEqual({ from: "app" });
  });

  it("is not used for another request, after it failed, or once it is old", async () => {
    runHeadScript();
    expect((await appStart(false)).data).toEqual({ from: "app" });

    send.mockRejectedValueOnce(new Error("offline"));
    runHeadScript();
    expect((await appStart(true)).data).toEqual({ from: "app" });

    vi.useFakeTimers({ toFake: ["Date"] });
    runHeadScript();
    vi.setSystemTime(Date.now() + 20_000);
    expect((await appStart(true)).data).toEqual({ from: "app" });
  });

  it("ends when the server never answers, instead of asking again", async () => {
    send.mockRejectedValueOnce(new DOMException("The operation timed out.", "TimeoutError"));
    runHeadScript();
    expect(send.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
    await expect(appStart(true)).rejects.toThrow("timed out");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("waits as long as a busy server says and asks once more", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    send.mockResolvedValueOnce(new Response("{}", { status: 503, headers: { "Retry-After": "5" } }));
    runHeadScript();
    const started = appStart(true);
    await vi.advanceTimersByTimeAsync(4_900);
    expect(send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_200);
    expect((await started).data).toEqual({ from: "app" });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("is not sent after signing out in this tab", () => {
    window.sessionStorage.setItem(LOGGED_OUT_SESSION_KEY, "1");
    runHeadScript();
    expect(send).not.toHaveBeenCalled();
  });
});
