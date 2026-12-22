"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ApiProblemError, createForgeApiClient, parseProblemResponse, type SessionResponse } from "../api/client";
import { createReadCache, isCacheablePath, type ReadCache } from "../api/read-cache";
import { isDemoMode } from "../config/mode";
import { OnlineStatusProvider, useOnlineStatus } from "./online-context";
import { CAPACITY_HEADER, parseCapacityHeader, sameCapacity, type CapacityNotice } from "@/shared/api/capacity";

const LOGOUT_EVENT_STORAGE_KEY = "forge.auth.logout-at";
const LOGGED_OUT_SESSION_KEY = "forge.auth.logged-out";

function setLoggedOutMarkers() {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(LOGGED_OUT_SESSION_KEY, "1");
    window.localStorage.setItem(LOGOUT_EVENT_STORAGE_KEY, String(Date.now()));
  } catch {
    // Ignore storage access errors in restricted contexts
  }
}

function clearLoggedOutMarker() {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(LOGGED_OUT_SESSION_KEY);
  } catch {
    // Ignore storage access errors
  }
}

function hasLoggedOutMarker(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.sessionStorage.getItem(LOGGED_OUT_SESSION_KEY) === "1";
  } catch {
    return false;
  }
}

class InMemoryCsrfStore {
  private token: string | null = null;

  get(): string | null {
    return this.token;
  }

  set(nextToken: string | null): void {
    this.token = nextToken;
  }
}

/** The session-bound fetch every module API file receives (CSRF, credentials, problem errors handled). */
export type ApiFetch = <T>(path: string, options?: ApiFetchOptions) => Promise<ApiFetchResult<T>>;

export interface ApiFetchOptions {
  method?: string;
  body?: unknown;
  idempotencyKey?: string;
  ifMatch?: string | number;
  /** Skip the short-lived read cache (still shares an identical request already in flight). */
  fresh?: boolean;
}

export interface ApiFetchResult<T> {
  data: T;
  etag: string | null;
}

export interface BranchSummary {
  id: string;
  name: string;
  timeZone: string;
  currency: string;
  defaultCountryCode: string;
  financialYearStartMonth: number;
  isDefault: boolean;
  activeMembers: number;
  staffCount: number;
  isCurrent: boolean;
}

interface SessionContextValue {
  loading: boolean;
  authenticated: boolean;
  mustChangePassword: boolean;
  online: boolean;
  /** Server capacity warning or read-only lock, from the last API response. */
  capacity: CapacityNotice | null;
  user: SessionResponse["user"];
  branchId: string | null;
  branchName: string | null;
  branches: BranchSummary[];
  refreshSession: () => Promise<void>;
  refreshBranches: () => Promise<void>;
  switchBranch: (branchId: string) => Promise<void>;
  createBranch: (input: {
    name: string;
    timeZone?: string;
    currency?: string;
    defaultCountryCode?: string;
    financialYearStartMonth?: number;
  }) => Promise<BranchSummary>;
  getCsrfToken: () => string | null;
  setCsrfToken: (token: string | null) => void;
  logout: (options?: { redirect?: boolean }) => Promise<void>;
  apiFetch: ApiFetch;
  apiClient: ReturnType<typeof createForgeApiClient>;
}

const SessionContext = createContext<SessionContextValue | null>(null);
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function SessionProviderInner({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<SessionResponse | null>(null);
  const [branches, setBranches] = useState<BranchSummary[]>([]);
  const [capacity, setCapacity] = useState<CapacityNotice | null>(null);
  // Kept strictly in memory (Part 1 section A6.1); never stored in localStorage/sessionStorage.
  const [csrfStore] = useState(() => new InMemoryCsrfStore());
  const inFlightSessionRef = useRef<Promise<SessionResponse | null> | null>(null);
  const inFlightGetsRef = useRef<Map<string, Promise<ApiFetchResult<unknown>>>>(new Map());
  const readCacheRef = useRef<ReadCache | null>(null);
  readCacheRef.current ??= createReadCache();
  const sessionReqSeqRef = useRef<number>(0);
  const lastSessionCheckAtRef = useRef<number>(0);
  // Whether a signed-in session is already showing, so a refresh can run without unmounting the screen.
  const signedInRef = useRef(false);
  useEffect(() => {
    signedInRef.current = session?.authenticated === true;
  }, [session]);
  const online = useOnlineStatus();

  const getCsrfToken = useCallback(() => csrfStore.get(), [csrfStore]);
  const setCsrfToken = useCallback((token: string | null) => csrfStore.set(token), [csrfStore]);
  const apiClient = useMemo(() => createForgeApiClient(() => csrfStore.get()), [csrfStore]);

  const fetchSessionPayload = useCallback(
    async (force = false): Promise<{ session: SessionResponse | null; stale: boolean }> => {
      if (isDemoMode()) {
        csrfStore.set(null);
        return {
          session: {
            authenticated: false,
            user: null,
            branchId: null,
            branchName: null,
            csrfToken: "",
            expiresAt: null,
            mustChangePassword: false,
          },
          stale: false,
        };
      }

      if (!force && inFlightSessionRef.current) {
        const sessionData = await inFlightSessionRef.current;
        return {
          session: sessionData,
          stale: false,
        };
      }

      const reqSeq = ++sessionReqSeqRef.current;
      let isStale = false;
      const requestPromise = (async (): Promise<SessionResponse | null> => {
        try {
          const { data } = await apiClient.GET("/api/v1/session");
          lastSessionCheckAtRef.current = Date.now();
          if (sessionReqSeqRef.current !== reqSeq) {
            isStale = true;
            return null;
          }
          if (data) {
            csrfStore.set(data.csrfToken);
            if (data.authenticated) {
              clearLoggedOutMarker();
            }
            return data;
          }
          csrfStore.set(null);
          return null;
        } catch {
          if (sessionReqSeqRef.current === reqSeq) {
            csrfStore.set(null);
          } else {
            isStale = true;
          }
          return null;
        } finally {
          if (sessionReqSeqRef.current === reqSeq) {
            inFlightSessionRef.current = null;
          }
        }
      })();

      inFlightSessionRef.current = requestPromise;
      const sessionData = await requestPromise;
      return { session: sessionData, stale: isStale };
    },
    [apiClient, csrfStore],
  );

  const refreshSession = useCallback(async () => {
    // Only the first check (or one after sign-out) shows the loading screen. Refreshing a signed-in session after
    // a save keeps the page mounted, so its "saved" message stays visible.
    if (!signedInRef.current) setLoading(true);
    const { session: next, stale } = await fetchSessionPayload(true);
    if (!stale) {
      setSession(next);
      if (!next?.authenticated) setBranches([]);
    }
    setLoading(false);
  }, [fetchSessionPayload]);

  const apiFetch = useCallback(
    async <T,>(path: string, options: ApiFetchOptions = {}): Promise<ApiFetchResult<T>> => {
      const method = (options.method ?? "GET").toUpperCase();
      const canCoalesce = SAFE_METHODS.has(method) && options.body === undefined;

      const cacheGeneration = readCacheRef.current?.generation ?? 0;
      const execute = async (retriedCsrf: boolean, retriedAuth: boolean): Promise<ApiFetchResult<T>> => {
        if (!SAFE_METHODS.has(method) && !csrfStore.get() && !isDemoMode()) {
          await fetchSessionPayload();
        }

        const headers = new Headers({ Accept: "application/json" });
        if (!SAFE_METHODS.has(method)) {
          const csrf = csrfStore.get();
          if (csrf) headers.set("X-CSRF-TOKEN", csrf);
        }
        if (options.idempotencyKey) {
          headers.set("Idempotency-Key", options.idempotencyKey);
        }
        if (options.ifMatch !== undefined) {
          const val = typeof options.ifMatch === "number" ? `"${options.ifMatch}"` : options.ifMatch;
          headers.set("If-Match", val);
        }
        if (options.body !== undefined) {
          headers.set("Content-Type", "application/json");
        }

        const timeoutSignal =
          typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(30000) : undefined;
        if (!SAFE_METHODS.has(method)) {
          // Any write may change what earlier reads returned: drop them here and in the user's other tabs, and stop
          // later reads from joining a request that started before the write.
          readCacheRef.current?.clear(true);
          inFlightGetsRef.current.clear();
        }
        const response = await fetch(path, {
          method,
          credentials: "include",
          cache: "no-store",
          headers,
          body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
          ...(timeoutSignal ? { signal: timeoutSignal } : {}),
        });

        if (path.startsWith("/api/") && !path.startsWith("/api/v1/health")) {
          const notice = parseCapacityHeader(response.headers.get(CAPACITY_HEADER));
          setCapacity((current) => (sameCapacity(current, notice) ? current : notice));
        }

        if (!response.ok) {
          const problemError = await parseProblemResponse(response);
          if (
            response.status === 403 &&
            !SAFE_METHODS.has(method) &&
            !retriedCsrf &&
            !isDemoMode() &&
            problemError.problem.type?.includes("csrf-validation-failed")
          ) {
            const refreshed = await fetchSessionPayload(true);
            if (!refreshed.stale) setSession(refreshed.session);
            return execute(true, retriedAuth);
          }
          if (response.status === 401 && !path.startsWith("/api/v1/auth/")) {
            const refreshed = await fetchSessionPayload(true);
            if (!refreshed.stale) setSession(refreshed.session);
            if (SAFE_METHODS.has(method) && !retriedAuth && refreshed.session?.authenticated) {
              return execute(retriedCsrf, true);
            }
          }
          throw problemError;
        }

        const etag = response.headers.get("ETag");
        const text = await response.text();
        const parsed = text ? (JSON.parse(text) as T) : ({} as T);
        if (
          parsed &&
          typeof parsed === "object" &&
          "csrfToken" in parsed &&
          typeof (parsed as { csrfToken?: unknown }).csrfToken === "string"
        ) {
          csrfStore.set((parsed as { csrfToken: string }).csrfToken);
        }
        if (!SAFE_METHODS.has(method)) {
          readCacheRef.current?.clear(true);
        } else if (method === "GET" && isCacheablePath(path)) {
          readCacheRef.current?.set(path, { data: parsed, etag }, cacheGeneration);
        }
        return { data: parsed, etag };
      };

      if (!canCoalesce) {
        return execute(false, false);
      }

      if (method === "GET" && !options.fresh && !isDemoMode()) {
        const cached = readCacheRef.current?.get<ApiFetchResult<T>>(path);
        if (cached) return cached;
      }

      const key = `${method}:${path}`;
      const existing = inFlightGetsRef.current.get(key) as Promise<ApiFetchResult<T>> | undefined;
      if (existing) return existing;

      const promise = execute(false, false).finally(() => {
        if (inFlightGetsRef.current.get(key) === promise) {
          inFlightGetsRef.current.delete(key);
        }
      });
      inFlightGetsRef.current.set(key, promise as Promise<ApiFetchResult<unknown>>);
      return promise;
    },
    [csrfStore, fetchSessionPayload],
  );

  const refreshBranches = useCallback(async () => {
    if (isDemoMode() || !session?.authenticated || session.mustChangePassword) {
      setBranches([]);
      return;
    }
    try {
      const { data } = await apiFetch<{ currentBranchId: string | null; items: BranchSummary[] }>("/api/v1/branches");
      setBranches(data.items);
    } catch {
      // Keep prior branch list if background refresh fails
    }
  }, [apiFetch, session]);

  const switchBranch = useCallback(
    async (nextBranchId: string) => {
      if (isDemoMode()) return;
      await apiFetch("/api/v1/auth/switch-branch", {
        method: "POST",
        body: { branchId: nextBranchId },
      });
      if (typeof window !== "undefined") {
        const path = window.location.pathname;
        if (path.startsWith("/members/") && path !== "/members/new" && path !== "/members/import") {
          window.location.replace("/members");
          return;
        }
        if (path.startsWith("/billing/")) {
          window.location.replace("/billing");
          return;
        }
        if (path.startsWith("/leads/")) {
          window.location.replace("/leads");
          return;
        }
        if (path.startsWith("/classes/") && path !== "/classes/new") {
          window.location.replace("/classes");
          return;
        }
        if (path.startsWith("/trainers/")) {
          window.location.replace("/trainers");
          return;
        }
        window.location.reload();
      }
    },
    [apiFetch],
  );

  const createBranch = useCallback(
    async (input: {
      name: string;
      timeZone?: string;
      currency?: string;
      defaultCountryCode?: string;
      financialYearStartMonth?: number;
    }): Promise<BranchSummary> => {
      const { data } = await apiFetch<{ branch: BranchSummary }>("/api/v1/branches", {
        method: "POST",
        body: {
          name: input.name.trim(),
          timeZone: input.timeZone?.trim() || null,
          currency: input.currency?.trim().toUpperCase() || null,
          defaultCountryCode: input.defaultCountryCode?.trim() || null,
          financialYearStartMonth: input.financialYearStartMonth ?? null,
        },
      });
      await refreshBranches();
      return data.branch;
    },
    [apiFetch, refreshBranches],
  );

  useEffect(() => {
    if (isDemoMode() || !session?.authenticated || session.mustChangePassword) {
      return;
    }
    let active = true;
    void apiFetch<{ currentBranchId: string | null; items: BranchSummary[] }>("/api/v1/branches")
      .then(({ data }) => {
        if (active) setBranches(data.items);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apiFetch, session?.authenticated, session?.mustChangePassword, session?.branchId]);

  // Cached reads belong to one user and branch: drop them whenever either changes (sign-in, sign-out, switch, expiry).
  const cacheScope = `${session?.authenticated ? "in" : "out"}:${session?.user?.id ?? ""}:${session?.branchId ?? ""}`;
  useEffect(() => {
    readCacheRef.current?.clear();
  }, [cacheScope]);
  useEffect(() => {
    const cache = readCacheRef.current ?? createReadCache();
    readCacheRef.current = cache;
    return () => {
      cache.dispose();
      if (readCacheRef.current === cache) readCacheRef.current = null;
    };
  }, []);

  const logout = useCallback(
    async (options?: { redirect?: boolean }) => {
      if (isDemoMode()) return;
      let logoutSucceeded = false;
      try {
        await apiFetch("/api/v1/auth/logout", { method: "POST" });
        logoutSucceeded = true;
      } catch {
        // Ignore network/already-expired errors and clear client session state unconditionally
      }
      csrfStore.set(null);
      readCacheRef.current?.clear(true);
      signedInRef.current = false;
      setSession(null);
      setBranches([]);
      setLoggedOutMarkers();
      if (options?.redirect !== false && typeof window !== "undefined") {
        window.location.replace("/login");
        return;
      }
      if (logoutSucceeded) {
        await refreshSession();
      } else {
        setLoading(false);
      }
    },
    [apiFetch, csrfStore, refreshSession],
  );

  useEffect(() => {
    let active = true;
    const syncSession = (force = false) => {
      void fetchSessionPayload(force).then(({ session: next, stale }) => {
        if (!active || stale) return;
        setSession(next);
        if (!next?.authenticated) setBranches([]);
        setLoading(false);
      });
    };

    syncSession(false);

    if (isDemoMode() || typeof window === "undefined") {
      return () => {
        active = false;
      };
    }

    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted || hasLoggedOutMarker()) {
        if (hasLoggedOutMarker()) setSession(null);
        setLoading(true);
        syncSession(true);
      }
    };

    const onPopState = () => {
      if (hasLoggedOutMarker()) setSession(null);
      syncSession(true);
    };

    const onFocusOrVisible = () => {
      if (document.visibilityState === "hidden") return;
      if (hasLoggedOutMarker()) {
        setSession(null);
      } else if (Date.now() - lastSessionCheckAtRef.current < 5000) {
        return;
      }
      syncSession(true);
    };

    const onStorage = (event: StorageEvent) => {
      if (event.key === LOGOUT_EVENT_STORAGE_KEY && event.newValue) {
        csrfStore.set(null);
        setSession(null);
        setLoading(false);
        const path = window.location.pathname;
        if (!["/", "/login", "/setup", "/offline", "/403", "/404"].includes(path)) {
          window.location.replace("/login");
        }
      }
    };

    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("popstate", onPopState);
    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);
    window.addEventListener("storage", onStorage);

    return () => {
      active = false;
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
      window.removeEventListener("storage", onStorage);
    };
  }, [csrfStore, fetchSessionPayload]);

  const value = useMemo<SessionContextValue>(
    () => ({
      loading,
      authenticated: Boolean(session?.authenticated),
      mustChangePassword: Boolean(session?.mustChangePassword),
      online,
      capacity,
      user: session?.user ?? null,
      branchId: session?.branchId ?? null,
      branchName: session?.branchName ?? null,
      branches,
      refreshSession,
      refreshBranches,
      switchBranch,
      createBranch,
      getCsrfToken,
      setCsrfToken,
      logout,
      apiFetch,
      apiClient,
    }),
    [
      loading,
      session,
      online,
      capacity,
      branches,
      refreshSession,
      refreshBranches,
      switchBranch,
      createBranch,
      getCsrfToken,
      setCsrfToken,
      logout,
      apiFetch,
      apiClient,
    ],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function SessionProvider({ children }: { children: React.ReactNode }) {
  return (
    <OnlineStatusProvider>
      <SessionProviderInner>{children}</SessionProviderInner>
    </OnlineStatusProvider>
  );
}

/** The session, or null outside a SessionProvider (for shared chrome that may render on its own). */
export function useOptionalSession() {
  return useContext(SessionContext);
}

export function useSession() {
  const ctx = useContext(SessionContext);
  if (!ctx) {
    throw new Error("useSession must be used inside SessionProvider");
  }
  return ctx;
}

export { ApiProblemError };
