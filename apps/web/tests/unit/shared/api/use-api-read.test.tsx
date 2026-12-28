// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useApiPages, useApiRead, type ApiPage } from "@/shared/api/use-api-read";
import type { ApiFetch } from "@/shared/auth/session-context";
import { LoadMore, ReadSection } from "@/shared/ui/read-section";
import { WhenVisible } from "@/shared/ui/when-visible";

const apiFetch = vi.fn();
const session: { apiFetch: typeof apiFetch; peekFetch?: typeof apiFetch; authenticated: boolean; branchId: string } = {
  apiFetch,
  authenticated: true,
  branchId: "br_1",
};
vi.mock("@/shared/auth/session-context", () => ({
  useSession: () => session,
  ApiProblemError: class ApiProblemError extends Error {},
}));

/** A promise the test settles itself, to order late answers. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  session.authenticated = true;
});
afterEach(() => {
  delete session.peekFetch;
  cleanup();
  vi.unstubAllGlobals();
});

describe("useApiRead", () => {
  it("sends nothing while the key is null, then reads once and keeps the answer over close and reopen", async () => {
    const read = vi.fn(async () => "rows");
    const { result, rerender } = renderHook(({ open }) => useApiRead(open ? "tab" : null, read, "Failed."), {
      initialProps: { open: false },
    });
    expect(read).not.toHaveBeenCalled();
    expect(result.current).toMatchObject({ data: null, loading: false, error: null });

    rerender({ open: true });
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.data).toBe("rows"));
    rerender({ open: false });
    rerender({ open: true });
    expect(result.current).toMatchObject({ data: "rows", loading: false });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("shows the answer of an earlier visit until the new one is in, and drops it when that fails", async () => {
    session.peekFetch = vi.fn(async () => ({ data: "earlier", etag: null }));
    const read = async (api: ApiFetch) => (await api<string>("/rows")).data;
    const now = deferred<{ data: string }>();
    apiFetch.mockReturnValueOnce(now.promise);
    const first = renderHook(() => useApiRead<string>("tab", read, "Failed."));
    await waitFor(() =>
      expect(first.result.current).toMatchObject({ data: "earlier", loading: false, refreshing: true }),
    );
    await act(async () => now.resolve({ data: "now" }));
    expect(first.result.current).toMatchObject({ data: "now", refreshing: false });

    const late = deferred<{ data: string }>();
    apiFetch.mockReturnValueOnce(late.promise);
    const second = renderHook(() => useApiRead<string>("tab", read, "Failed."));
    await waitFor(() => expect(second.result.current.data).toBe("earlier"));
    await act(async () => late.reject(new Error("refused")));
    expect(second.result.current).toMatchObject({ data: null, error: "Failed.", refreshing: false });
  });

  it("does not read when signed out", () => {
    session.authenticated = false;
    const read = vi.fn(async () => "rows");
    renderHook(() => useApiRead("tab", read, "Failed."));
    expect(read).not.toHaveBeenCalled();
  });

  it("reports a failure once and recovers on reload", async () => {
    const read = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error("boom")).mockResolvedValue("rows");
    const { result } = renderHook(() => useApiRead("tab", read, "Could not load the rows."));
    await waitFor(() => expect(result.current.error).toBe("Could not load the rows."));
    expect(result.current).toMatchObject({ data: null, loading: false });
    expect(read).toHaveBeenCalledTimes(1);

    await act(() => result.current.reload());
    expect(result.current).toMatchObject({ data: "rows", error: null, loading: false });
  });

  it("keeps the data on screen while refreshing, and says so when the refresh fails", async () => {
    const next = deferred<string>();
    const read = vi.fn<() => Promise<string>>().mockResolvedValueOnce("old").mockReturnValueOnce(next.promise);
    const { result } = renderHook(() => useApiRead("tab", read, "Could not refresh."));
    await waitFor(() => expect(result.current.data).toBe("old"));
    act(() => void result.current.reload());
    expect(result.current).toMatchObject({ data: "old", refreshing: true, loading: false });
    await act(async () => next.reject(new Error("offline")));
    expect(result.current).toMatchObject({ data: "old", refreshing: false, error: "Could not refresh." });
  });

  it("ignores an answer that arrives after the key changed", async () => {
    const slow = deferred<string>();
    const fast = deferred<string>();
    const { result, rerender } = renderHook(
      ({ tab }) => useApiRead(tab, () => (tab === "slow" ? slow.promise : fast.promise), "Failed."),
      { initialProps: { tab: "slow" } },
    );
    rerender({ tab: "fast" });
    await act(async () => fast.resolve("fast rows"));
    await act(async () => slow.resolve("slow rows"));
    expect(result.current.data).toBe("fast rows");
  });

  it("does not show one filter's rows as another's unless asked to keep them", async () => {
    const pending = deferred<string>();
    const run = (keepPrevious: boolean) =>
      renderHook(
        ({ tab }) =>
          useApiRead(tab, () => (tab === "a" ? Promise.resolve("a rows") : pending.promise), "Failed.", {
            keepPrevious,
          }),
        { initialProps: { tab: "a" } },
      );
    const plain = run(false);
    await waitFor(() => expect(plain.result.current.data).toBe("a rows"));
    plain.rerender({ tab: "b" });
    expect(plain.result.current).toMatchObject({ data: null, loading: true });

    const kept = run(true);
    await waitFor(() => expect(kept.result.current.data).toBe("a rows"));
    kept.rerender({ tab: "b" });
    expect(kept.result.current).toMatchObject({ data: "a rows", loading: true });
  });

  it("reads again on the next opening when a write happened while the section was closed", async () => {
    const read = vi.fn<() => Promise<string>>().mockResolvedValueOnce("old").mockResolvedValueOnce("new");
    const { result, rerender } = renderHook(({ open }) => useApiRead(open ? "tab" : null, read, "Failed."), {
      initialProps: { open: true },
    });
    await waitFor(() => expect(result.current.data).toBe("old"));
    rerender({ open: false });
    await act(() => result.current.reload());
    expect(read).toHaveBeenCalledTimes(1);
    rerender({ open: true });
    expect(result.current).toMatchObject({ data: null, loading: true });
    await waitFor(() => expect(result.current.data).toBe("new"));
  });
});

describe("useApiPages", () => {
  type Page = ApiPage<string>;

  it("appends the next page once per click and stops at the end", async () => {
    const more = deferred<Page>();
    const read = vi.fn((_api: unknown, cursor: string | null) =>
      cursor === null ? Promise.resolve<Page>({ items: ["1"], nextCursor: "c1" }) : more.promise,
    );
    const { result } = renderHook(() => useApiPages("list", read, "Failed."));
    await waitFor(() => expect(result.current.items).toEqual(["1"]));
    act(() => void result.current.loadMore());
    act(() => void result.current.loadMore());
    expect(result.current.loadingMore).toBe(true);
    await act(async () => more.resolve({ items: ["2"], nextCursor: null }));
    expect(result.current).toMatchObject({ items: ["1", "2"], hasMore: false, loadingMore: false });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("drops a page that belongs to an earlier search", async () => {
    const late = deferred<Page>();
    const { result, rerender } = renderHook(
      ({ q }) =>
        useApiPages<Page>(
          q,
          (_api, cursor) => (cursor ? late.promise : Promise.resolve({ items: [`${q}-1`], nextCursor: `${q}-cursor` })),
          "Failed.",
        ),
      { initialProps: { q: "a" } },
    );
    await waitFor(() => expect(result.current.items).toEqual(["a-1"]));
    act(() => void result.current.loadMore());
    rerender({ q: "b" });
    await waitFor(() => expect(result.current.items).toEqual(["b-1"]));
    await act(async () => late.resolve({ items: ["a-2"], nextCursor: null }));
    expect(result.current).toMatchObject({ items: ["b-1"], hasMore: true, loadingMore: false });
  });

  it("keeps the rows when the next page fails and lets the user try again", async () => {
    const read = vi
      .fn<(api: unknown, cursor: string | null) => Promise<Page>>()
      .mockResolvedValueOnce({ items: ["1"], nextCursor: "c1" })
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ items: ["2"], nextCursor: null });
    function List() {
      const list = useApiPages("list", read, "Could not load more.");
      return (
        <ReadSection read={list} label="rows">
          {({ items }) => (
            <>
              <p>{items.join(",")}</p>
              <LoadMore read={list} label="Load more rows" />
            </>
          )}
        </ReadSection>
      );
    }
    render(<List />);
    fireEvent.click(await screen.findByRole("button", { name: "Load more rows" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load more.");
    expect(screen.getByText("1")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Load more rows" }));
    expect(await screen.findByText("1,2")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("ReadSection", () => {
  it("announces loading, shows the error with a retry, and keeps focus inside the section", async () => {
    const read = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error("boom")).mockResolvedValue("Ledger");
    function Section() {
      const ledger = useApiRead("ledger", read, "Could not load the ledger.");
      return (
        <ReadSection read={ledger} label="ledger">
          {(text) => <p>{text}</p>}
        </ReadSection>
      );
    }
    render(<Section />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading ledger…");
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the ledger.");
    const retry = screen.getByRole("button", { name: "Try again: ledger" });
    const section = retry.closest("[aria-busy]");
    retry.focus();
    fireEvent.click(retry);
    expect(section).toHaveFocus();
    expect(await screen.findByText("Ledger")).toBeInTheDocument();
    expect(section).toHaveFocus();
  });
});

describe("WhenVisible", () => {
  it("mounts its children only when they come near the screen, and keeps them", () => {
    let notify: ((entries: { isIntersecting: boolean }[]) => void) | undefined;
    const disconnect = vi.fn();
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
          notify = callback;
        }
        observe = vi.fn();
        disconnect = disconnect;
      },
    );
    render(
      <WhenVisible>
        <p>Videos</p>
      </WhenVisible>,
    );
    expect(screen.queryByText("Videos")).not.toBeInTheDocument();
    act(() => notify!([{ isIntersecting: false }]));
    expect(screen.queryByText("Videos")).not.toBeInTheDocument();
    act(() => notify!([{ isIntersecting: true }]));
    expect(screen.getByText("Videos")).toBeInTheDocument();
    expect(disconnect).toHaveBeenCalled();
  });

  it("mounts them at once where the browser cannot observe", async () => {
    render(
      <WhenVisible>
        <p>Videos</p>
      </WhenVisible>,
    );
    expect(await screen.findByText("Videos")).toBeInTheDocument();
  });
});
