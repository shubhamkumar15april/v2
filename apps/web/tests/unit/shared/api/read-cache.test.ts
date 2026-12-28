import { describe, expect, it } from "vitest";
import { createReadCache, isCacheablePath } from "@/shared/api/read-cache";

function clock(start = 1_000) {
  let now = start;
  return { now: () => now, advance: (ms: number) => (now += ms) };
}

describe("read cache", () => {
  it("serves a read until it expires", () => {
    const time = clock();
    const cache = createReadCache({ ttlMs: 10_000, now: time.now });
    cache.set("/api/v1/members", { items: [1] });
    time.advance(9_999);
    expect(cache.get("/api/v1/members")).toEqual({ items: [1] });
    time.advance(1);
    expect(cache.get("/api/v1/members")).toBeUndefined();
    cache.dispose();
  });

  it("keeps trend figures for two minutes, until something is saved", () => {
    const time = clock();
    const cache = createReadCache({ ttlMs: 10_000, now: time.now });
    const insights = "/api/v1/insights/summary?period=30d";
    cache.set(insights, 1);
    time.advance(119_999);
    expect(cache.get(insights)).toBe(1);
    time.advance(1);
    expect(cache.get(insights)).toBeUndefined();
    cache.set(insights, 2);
    cache.clear();
    expect(cache.get(insights)).toBeUndefined();
    cache.dispose();
  });

  it("still shows a list for five minutes while its new answer loads, but never money or check-ins", () => {
    const time = clock();
    const cache = createReadCache({ ttlMs: 10_000, now: time.now });
    const paths = [
      "/api/v1/members?limit=50",
      "/api/v1/members/m1",
      "/api/v1/invoices?status=due",
      "/api/v1/check-ins",
    ];
    for (const path of paths) cache.set(path, path);
    expect(cache.peek(paths[0]!)).toBeUndefined();
    time.advance(10_000);
    expect(cache.get(paths[0]!)).toBeUndefined();
    expect(paths.map((path) => cache.peek(path))).toEqual([paths[0], undefined, undefined, undefined]);
    time.advance(5 * 60_000);
    expect(cache.peek(paths[0]!)).toBeUndefined();

    cache.set(paths[0]!, 1);
    time.advance(10_000);
    cache.clear();
    expect(cache.peek(paths[0]!)).toBeUndefined();
    cache.dispose();
  });

  it("returns copies, so a caller mutating its data cannot change the next read", () => {
    const cache = createReadCache();
    const stored = { items: [{ name: "Riya" }] };
    cache.set("/api/v1/members", stored);
    stored.items[0]!.name = "changed before read";
    const first = cache.get<typeof stored>("/api/v1/members")!;
    first.items[0]!.name = "changed by a screen";
    expect(cache.get<typeof stored>("/api/v1/members")!.items[0]!.name).toBe("Riya");
    cache.dispose();
  });

  it("drops the oldest entry past the size limit", () => {
    const cache = createReadCache({ maxEntries: 2 });
    cache.set("/a", 1);
    cache.set("/b", 2);
    cache.set("/c", 3);
    expect(cache.size).toBe(2);
    expect(cache.get("/a")).toBeUndefined();
    expect(cache.get("/c")).toBe(3);
    cache.dispose();
  });

  it("refuses a response that started before a clear (it may predate a write)", () => {
    const cache = createReadCache();
    const startedAt = cache.generation;
    cache.clear();
    cache.set("/api/v1/members", { stale: true }, startedAt);
    expect(cache.get("/api/v1/members")).toBeUndefined();
    cache.set("/api/v1/members", { stale: false }, cache.generation);
    expect(cache.get("/api/v1/members")).toEqual({ stale: false });
    cache.dispose();
  });

  it("stores nothing when the TTL is zero", () => {
    const cache = createReadCache({ ttlMs: 0 });
    cache.set("/api/v1/members", 1);
    expect(cache.size).toBe(0);
    cache.dispose();
  });

  it.runIf(typeof BroadcastChannel === "function")("clears the user's other tabs on a broadcast clear", async () => {
    const tabA = createReadCache();
    const tabB = createReadCache();
    tabB.set("/api/v1/members", 1);
    tabA.clear(true);
    await expect.poll(() => tabB.size).toBe(0);
    tabA.dispose();
    tabB.dispose();
    expect(() => tabA.clear(true)).not.toThrow();
  });

  it("never caches session, sign-in, setup or health reads", () => {
    for (const path of ["/api/v1/session", "/api/v1/auth/mfa", "/api/v1/health", "/other"]) {
      expect(isCacheablePath(path), path).toBe(false);
    }
    for (const path of ["/api/v1/members?q=a", "/api/v1/sessions-report", "/api/v1/setups", "/api/v1/classes/c_1"]) {
      expect(isCacheablePath(path), path).toBe(true);
    }
  });
});
