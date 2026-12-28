// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiProblemError } from "@/shared/api/client";
import { markPeek } from "@/shared/api/read-cache";
import { useScreenRead } from "@/shared/api/use-screen-read";
import type { ApiFetch } from "@/shared/auth/session-context";

interface Page {
  rows: { items: string[] } | null;
  staff: { items: string[] } | null;
  unavailable: string[];
}

/** A server that answers the opening read with `page`, or fails with `status`; every other path names itself. */
function server(page: Page | number) {
  const calls: string[] = [];
  const apiFetch = vi.fn(async (path: string) => {
    calls.push(path);
    if (path.startsWith("/page")) {
      if (typeof page === "number") throw new ApiProblemError(page, { status: page, title: "x", detail: "x" });
      return { data: page, etag: null };
    }
    return { data: { items: [path] }, etag: null };
  }) as unknown as ApiFetch;
  return { apiFetch, calls };
}

const rows = async (api: ApiFetch, cursor: string | null) =>
  (await api<{ items: string[] }>(`/rows?cursor=${cursor ?? ""}`)).data;
const staff = async (api: ApiFetch) => (await api<{ items: string[] }>("/staff")).data;
const page: Page = { rows: { items: ["r"] }, staff: { items: ["s"] }, unavailable: [] };

describe("useScreenRead", () => {
  it("takes each section from the opening read once, then calls the section's own read", async () => {
    const { apiFetch, calls } = server(page);
    const { result } = renderHook(() => useScreenRead<Page>("/page"));
    expect(await result.current.pages("rows", rows, { main: true })(apiFetch)).toEqual({ items: ["r"] });
    expect(await result.current.feed("staff", staff)(apiFetch)).toEqual({ items: ["s"] });
    expect(new Set(calls)).toEqual(new Set(["/page"]));
    await result.current.pages("rows", rows, { main: true })(apiFetch, "c1");
    await result.current.pages("rows", rows, { main: true })(apiFetch);
    await result.current.feed("staff", staff)(apiFetch);
    expect(calls.slice(2)).toEqual(["/rows?cursor=c1", "/rows?cursor=", "/staff"]);
  });

  it("shows an earlier answer without using up the opening read", async () => {
    const { apiFetch, calls } = server(page);
    const earlier = markPeek(server({ ...page, rows: { items: ["old"] } }).apiFetch);
    const { result } = renderHook(() => useScreenRead<Page>("/page"));
    const read = result.current.pages("rows", rows, { main: true });
    expect(await read(earlier)).toEqual({ items: ["old"] });
    expect(await read(apiFetch)).toEqual({ items: ["r"] });
    expect(calls).toEqual(["/page"]);
  });

  it("does not answer a changed search from the opening read, but still answers the other sections", async () => {
    const { apiFetch, calls } = server(page);
    const { result, rerender } = renderHook(({ url }) => useScreenRead<Page>(url), { initialProps: { url: "/page" } });
    await result.current.feed("staff", staff)(apiFetch);
    rerender({ url: "/page?q=a" });
    await result.current.pages("rows", rows, { main: true })(apiFetch);
    expect(calls).toEqual(["/page", "/rows?cursor="]);
  });

  it("reads a section the server could not add on its own", async () => {
    const { apiFetch, calls } = server({ ...page, staff: null, unavailable: ["staff"] });
    const { result } = renderHook(() => useScreenRead<Page>("/page"));
    expect(await result.current.feed("staff", staff)(apiFetch)).toEqual({ items: ["/staff"] });
    expect(calls).toEqual(["/page", "/staff"]);
  });

  it("reports the opening read's failure for the main list and tries the others on their own", async () => {
    const { apiFetch, calls } = server(500);
    const { result } = renderHook(() => useScreenRead<Page>("/page"));
    await expect(result.current.pages("rows", rows, { main: true })(apiFetch)).rejects.toMatchObject({ status: 500 });
    expect(await result.current.feed("staff", staff)(apiFetch)).toEqual({ items: ["/staff"] });
    expect(calls).toEqual(["/page", "/page", "/staff"]);
  });

  it.each([401, 403, 409, 429, 503])("sends nothing more after a %i", async (status) => {
    const { apiFetch, calls } = server(status);
    const { result } = renderHook(() => useScreenRead<Page>("/page"));
    await expect(result.current.feed("staff", staff)(apiFetch)).rejects.toMatchObject({ status });
    expect(calls).toEqual(["/page"]);
  });
});
