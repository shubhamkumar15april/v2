// Short-lived, memory-only cache for API reads (GET), used by apiFetch. It keeps repeat reads (screen remounts,
// tab switches, the same list opened from two panels) from reaching the API and database.
//
// Safety rules:
// - Memory only: never localStorage, IndexedDB or the service worker. Gone when the tab closes.
// - Scoped to one signed-in user and branch: clear() runs on sign-in, sign-out, branch switch and session expiry.
// - Any write (POST/PUT/PATCH/DELETE), successful or not, clears everything, in this tab and in the user's other
//   tabs (BroadcastChannel), so a screen never shows data older than the user's own last change.
// - Callers get a copy, so a screen mutating its data cannot change what the next screen reads.
// - After 10 seconds a list may still be shown while its new answer loads (peek), for 5 minutes. Only the lists in
//   SHOWN_WHILE_LOADING; never money owed, payments, the cash desk or check-in, where someone acts on what they see.
// - Trend figures and the all-branches totals (SLOW_TO_CHANGE) stay fresh for 2 minutes: they are the heaviest reads and
//   nobody acts on them by the second. Analytics offers Refresh (`{ fresh: true }`).
// - Never cached: session, sign-in, setup and health paths (see UNCACHED).

export interface ReadCacheOptions {
  /** How long a read stays fresh, in milliseconds. */
  ttlMs?: number;
  /** Most entries kept; the oldest is dropped first. */
  maxEntries?: number;
  /** Clock (tests). */
  now?: () => number;
}

export interface ReadCache {
  get<T>(key: string): T | undefined;
  /** An answer past its time that may be shown until the new one is in. Nothing for a read that `get` still answers. */
  peek<T>(key: string): T | undefined;
  /**
   * Stores a read. Pass the `generation` seen when the request started: if a clear() happened since, the response
   * may predate a write and is not stored.
   */
  set(key: string, value: unknown, generation?: number): void;
  /** Increases on every clear(). */
  readonly generation: number;
  /** Drops every entry; `broadcast` also tells the user's other tabs. */
  clear(broadcast?: boolean): void;
  readonly size: number;
  dispose(): void;
}

export const READ_CACHE_TTL_MS = 10_000;
export const SLOW_TO_CHANGE_TTL_MS = 2 * 60_000;
export const SHOWN_WHILE_LOADING_MS = 5 * 60_000;
export const READ_CACHE_MAX_ENTRIES = 150;
const CHANNEL = "forge.api-read-cache";

const UNCACHED = [
  /^\/api\/v1\/session(?:[/?]|$)/,
  /^\/api\/v1\/auth\//,
  /^\/api\/v1\/setup(?:[/?]|$)/,
  /^\/api\/v1\/health(?:[/?]|$)/,
];

const SLOW_TO_CHANGE = /^\/api\/v1\/(?:insights\/summary|branches\/overview)(?:\?|$)/;

const SHOWN_WHILE_LOADING =
  /^\/api\/v1\/(?:overview|insights\/summary|branches\/overview|members|members\/inactive|classes|trainers|plans|leads|announcements|assets|shifts|complaints|audit|media\/library)(?:\?|$)/;

type Fetcher = (...args: never[]) => unknown;
const peeks = new WeakSet<Fetcher>();
/** Marks a fetch that only repeats earlier answers, so `useScreenRead` does not take it for the page's opening read. */
export function markPeek<F extends Fetcher>(fetcher: F): F {
  peeks.add(fetcher);
  return fetcher;
}
export const isPeek = (fetcher: Fetcher) => peeks.has(fetcher);

/** True for paths whose reads may be served from the cache. */
export function isCacheablePath(path: string): boolean {
  return path.startsWith("/api/v1/") && !UNCACHED.some((pattern) => pattern.test(path));
}

const copy = <T>(value: T): T =>
  typeof structuredClone === "function" ? structuredClone(value) : (JSON.parse(JSON.stringify(value)) as T);

export function createReadCache(options: ReadCacheOptions = {}): ReadCache {
  const ttlMs = options.ttlMs ?? READ_CACHE_TTL_MS;
  const maxEntries = options.maxEntries ?? READ_CACHE_MAX_ENTRIES;
  const now = options.now ?? Date.now;
  const freshFor = (key: string) => (SLOW_TO_CHANGE.test(key) ? Math.max(ttlMs, SLOW_TO_CHANGE_TTL_MS) : ttlMs);
  const entries = new Map<string, { value: unknown; expiresAt: number }>();
  const mayShow = (key: string, entry: { expiresAt: number }) =>
    SHOWN_WHILE_LOADING.test(key) && now() < entry.expiresAt + SHOWN_WHILE_LOADING_MS;
  let generation = 0;
  const drop = () => {
    generation += 1;
    entries.clear();
  };
  const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(CHANNEL) : null;
  if (channel) channel.onmessage = drop;

  return {
    get<T>(key: string): T | undefined {
      const entry = entries.get(key);
      if (!entry) return undefined;
      if (entry.expiresAt <= now()) {
        if (!mayShow(key, entry)) entries.delete(key);
        return undefined;
      }
      return copy(entry.value as T);
    },
    peek<T>(key: string): T | undefined {
      const entry = entries.get(key);
      if (!entry || entry.expiresAt > now() || !mayShow(key, entry)) return undefined;
      return copy(entry.value as T);
    },
    set(key, value, startedAt = generation) {
      if (ttlMs <= 0 || startedAt !== generation) return;
      entries.delete(key);
      entries.set(key, { value: copy(value), expiresAt: now() + freshFor(key) });
      while (entries.size > maxEntries) {
        const oldest = entries.keys().next().value;
        if (oldest === undefined) break;
        entries.delete(oldest);
      }
    },
    clear(broadcast = false) {
      drop();
      if (!broadcast || !channel) return;
      try {
        channel.postMessage("clear");
      } catch {
        // Channel already closed (provider unmounting): nothing left to notify.
      }
    },
    get generation() {
      return generation;
    },
    get size() {
      return entries.size;
    },
    dispose() {
      entries.clear();
      channel?.close();
    },
  };
}
