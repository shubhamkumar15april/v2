"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ApiProblemError,
  createForgeApiClient,
  parseProblemResponse,
  retryDelay,
  timeLimit,
  type SessionResponse,
} from "../api/client";
import type { components } from "@/generated/api-schema";
import { Progress, readAnswer } from "../api/page-parts";
import { createReadCache, isCacheablePath, type ReadCache } from "../api/read-cache";
import { HOME_PATHS, LOGGED_OUT_SESSION_KEY, fetchSession, startIncludes } from "../api/early-session";
import { StartReads, type StartAnswer } from "../api/start-reads";
import { isDemoMode } from "../config/mode";
import { OnlineStatusProvider, useOnlineStatus } from "./online-context";
import {
  BRANCH_HEADER,
  SESSION_CHANNEL,
  changesSessionIdentity,
  pageNavigation,
  reloadForSessionChange,
  sessionIdentityChanged,
} from "./session-identity";
import { trackUnsavedInput, type UnsavedInputTracker } from "./unsaved-input";
import { CAPACITY_HEADER, parseCapacityHeader, sameCapacity, type CapacityNotice } from "@/shared/api/capacity";

const LOGOUT_EVENT_STORAGE_KEY = "forge.auth.logout-at";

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
  /**
   * For a page's read with an `include` list: gets the answer so far, first the page's own fields and then again with
   * every part that arrives. Not called when the whole answer is on hand.
   */
  onPart?: (soFar: never) => void;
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
  isCurrent: boolean;
  /** When an Owner closed the branch; null or absent while it is open. */
  closedAt?: string | null;
  /** Invoice profile (GET /branches); absent on a branch just created until the list is read again. */
  address?: string | null;
  upiVpa?: string | null;
  upiPayeeName?: string | null;
  /** Razorpay is connected, so the desk can use Pay now. */
  onlinePayments?: boolean;
}

/** Whether `branches` can be relied on: "error" after a failed read, even when an earlier list is still on hand. */
export type BranchListStatus = "loading" | "ready" | "error";

interface BranchListState {
  items: BranchSummary[];
  status: BranchListStatus;
}

/**
 * How soon returning to the window asks again who is signed in. The server checks every request by itself; this only
 * keeps the screen in step, and other tabs announce their own sign-out or branch switch at once.
 */
const SESSION_RECHECK_MS = 60_000;

type StartPreferences = components["schemas"]["SessionIncludedDto"]["preferences"];

/** Cached reads belong to one user and branch. */
const cacheScopeOf = (session: Pick<SessionResponse, "authenticated" | "user" | "branchId"> | null) =>
  `${session?.authenticated ? "in" : "out"}:${session?.user?.id ?? ""}:${session?.branchId ?? ""}`;

/** Something about their own account comes first; until then the server refuses everything else. */
const isHeldBack = (session: SessionResponse | null) =>
  session?.mustChangePassword === true || session?.twoStepSetupRequired === true;

const noBranches: BranchListState = { items: [], status: "loading" };

/** The state after a read; null means it failed: the names stay for the switcher, everything else must not rely on them. */
const afterBranchRead =
  (items: BranchSummary[] | null) =>
  (current: BranchListState): BranchListState =>
    items ? { items, status: "ready" } : { ...current, status: "error" };

interface SessionContextValue {
  loading: boolean;
  authenticated: boolean;
  mustChangePassword: boolean;
  /** The organization asks this person for two-step sign-in: until it is set up only My Account works. */
  twoStepSetupRequired: boolean;
  online: boolean;
  /** Server capacity warning or read-only lock, from the last API response. */
  capacity: CapacityNotice | null;
  /** Another tab changed the branch or user while this page held typed input: show a banner, saving is refused. */
  sessionMoved: boolean;
  /** Leaves the stale page (detail pages go to their list) after `sessionMoved`. */
  reloadAfterSessionMove: () => void;
  user: SessionResponse["user"];
  /** The user's preferences as the app started with them, so the first page already opens with their page sizes. */
  startPreferences?: StartPreferences;
  /** Two-step sign-in of the signed-in user; null when signed out. */
  mfa: SessionResponse["mfa"];
  branchId: string | null;
  branchName: string | null;
  /** Currency and time zone of the active branch; they come with the session, so they never wait for `branches`. */
  branchCurrency: string | null;
  branchTimeZone: string | null;
  /** The Owner closed the active branch: its records stay, but the server refuses new business (409 branch-closed). */
  branchClosed: boolean;
  branches: BranchSummary[];
  branchesStatus: BranchListStatus;
  refreshSession: () => Promise<void>;
  refreshBranches: () => Promise<void>;
  /** Switches the session's branch, then opens `goTo`, or this page (its list, for one record) in the new branch. */
  switchBranch: (branchId: string, goTo?: string) => Promise<void>;
  createBranch: (input: {
    name: string;
    timeZone?: string;
    currency?: string;
    defaultCountryCode?: string;
    financialYearStartMonth?: number;
  }) => Promise<BranchSummary>;
  getCsrfToken: () => string | null;
  setCsrfToken: (token: string | null) => void;
  /** Ends this device's session, or with `everywhere` all of the account's sessions (it rejects if those stay open). */
  logout: (options?: { redirect?: boolean; everywhere?: boolean }) => Promise<void>;
  apiFetch: ApiFetch;
  /** Answers a list from an earlier visit without asking the server, or rejects; `useApiRead` shows it meanwhile. */
  peekFetch?: ApiFetch;
  apiClient: ReturnType<typeof createForgeApiClient>;
}

export const SessionContext = createContext<SessionContextValue | null>(null);
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function SessionProviderInner({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<SessionResponse | null>(null);
  const [branchList, setBranchList] = useState<BranchListState>(noBranches);
  const branchListSeqRef = useRef(0);
  const [capacity, setCapacity] = useState<CapacityNotice | null>(null);
  // Kept strictly in memory (Part 1 section A6.1); never stored in localStorage/sessionStorage.
  const [csrfStore] = useState(() => new InMemoryCsrfStore());
  const inFlightSessionRef = useRef<Promise<SessionResponse | null> | null>(null);
  const inFlightGetsRef = useRef<Map<string, { answer: Promise<ApiFetchResult<unknown>>; progress: Progress }>>(
    new Map(),
  );
  // What the app start is still bringing.
  const startReadsRef = useRef<StartReads | null>(null);
  const readCacheRef = useRef<ReadCache | null>(null);
  readCacheRef.current ??= createReadCache();
  const [startPreferences, setStartPreferences] = useState<StartPreferences>(null);
  // The user and branch whose app start filled the read cache.
  const seededScopeRef = useRef<string | null>(null);
  const sessionReqSeqRef = useRef<number>(0);
  const lastSessionCheckAtRef = useRef<number>(0);
  // Whether a signed-in session is already showing, so a refresh can run without unmounting the screen.
  const signedInRef = useRef(false);
  // The session this tab is showing, compared with each background re-check (another tab may have changed it).
  const shownSessionRef = useRef<SessionResponse | null>(null);
  const sessionChannelRef = useRef<BroadcastChannel | null>(null);
  const unsavedInputRef = useRef<UnsavedInputTracker | null>(null);
  const [sessionMoved, setSessionMoved] = useState(false);
  // A layout effect, because child screens send their first reads from effects that run before this provider's own:
  // those reads must already name the branch.
  useLayoutEffect(() => {
    signedInRef.current = session?.authenticated === true;
    shownSessionRef.current = session;
  }, [session]);
  const online = useOnlineStatus();

  // This tab's user or branch is no longer the session's (another tab switched or signed in). Reload, unless the page
  // holds typed input: then keep it on screen under a banner; the server refuses its requests until the reload.
  const handleSessionMoved = useCallback(() => {
    readCacheRef.current?.clear();
    if (unsavedInputRef.current?.hasUnsavedInput()) setSessionMoved(true);
    else reloadForSessionChange();
  }, []);

  const getCsrfToken = useCallback(() => csrfStore.get(), [csrfStore]);
  const setCsrfToken = useCallback((token: string | null) => csrfStore.set(token), [csrfStore]);
  const apiClient = useMemo(() => createForgeApiClient(() => csrfStore.get()), [csrfStore]);

  /**
   * The session, as soon as it and the user's preferences are in: the first page opens with their page sizes. The other
   * parts of the app start are handed on as they arrive.
   */
  const openStart = useCallback(
    (response: Response, opensHome: boolean, isCurrent: () => boolean): Promise<StartAnswer> => {
      let latest: StartAnswer | null = null;
      let reads: StartReads | null = null;
      return new Promise((resolve, reject) => {
        const take = (soFar: StartAnswer) => {
          const cache = readCacheRef.current;
          if (!latest && soFar.authenticated && soFar.included && cache && isCurrent()) {
            cache.clear();
            reads = startReadsRef.current = new StartReads(cache, opensHome);
            seededScopeRef.current = cacheScopeOf(soFar);
          }
          latest = soFar;
          if (soFar.included) reads?.take(soFar.included);
          if (soFar.included?.preferences !== undefined) resolve(soFar);
        };
        readAnswer<StartAnswer>(response, take)
          .then(take)
          .then(
            () => null,
            (error: unknown) => error,
          )
          .then((error) => {
            // Cut off after the session itself: the pages ask for the rest on their own.
            reads?.end();
            if (latest) resolve(latest);
            else reject(error as Error);
          });
      });
    },
    [],
  );

  const fetchSessionPayload = useCallback(
    async (force = false): Promise<{ session: SessionResponse | null; stale: boolean }> => {
      if (isDemoMode()) {
        csrfStore.set(null);
        return {
          session: {
            initialized: true,
            authenticated: false,
            user: null,
            branchId: null,
            branchName: null,
            branchCurrency: null,
            branchTimeZone: null,
            branchClosed: false,
            csrfToken: "",
            expiresAt: null,
            mustChangePassword: false,
            twoStepSetupRequired: false,
            mfa: null,
            emailCodes: false,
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
      // The server says "signed out" with a 200. No usable answer (busy, offline, too slow) says nothing about who is
      // signed in, so a screen that is open stays open; its own requests report what is wrong.
      const unanswered = (): SessionResponse | null => {
        if (signedInRef.current && shownSessionRef.current) return shownSessionRef.current;
        csrfStore.set(null);
        return null;
      };
      const requestPromise = (async (): Promise<SessionResponse | null> => {
        try {
          // The first check, and the one after signing in or choosing a password, brings what every page needs; a
          // re-check of the session on screen asks for the session alone.
          const starting = !signedInRef.current || isHeldBack(shownSessionRef.current);
          const opensHome = starting && HOME_PATHS.includes(window.location.pathname);
          const { response } = await apiClient.GET("/api/v1/session", {
            params: { query: starting ? { include: startIncludes(opensHome) } : {} },
            fetch: fetchSession,
            parseAs: "stream",
          });
          const isCurrent = () => sessionReqSeqRef.current === reqSeq;
          const data = response.ok ? await openStart(response, opensHome, isCurrent) : null;
          lastSessionCheckAtRef.current = Date.now();
          if (!isCurrent()) {
            isStale = true;
            return null;
          }
          if (data) {
            const { included: start, ...session } = data;
            csrfStore.set(data.csrfToken);
            if (data.authenticated) {
              clearLoggedOutMarker();
            }
            if (start && data.authenticated) {
              setStartPreferences(start.preferences ?? null);
              const notice = parseCapacityHeader(response.headers.get(CAPACITY_HEADER));
              setCapacity((current) => (sameCapacity(current, notice) ? current : notice));
            }
            return session;
          }
          return unanswered();
        } catch {
          if (sessionReqSeqRef.current === reqSeq) return unanswered();
          isStale = true;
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
    [apiClient, csrfStore, openStart],
  );

  const refreshSession = useCallback(async () => {
    // Only the first check (or one after sign-out) shows the loading screen. Refreshing a signed-in session after
    // a save keeps the page mounted, so its "saved" message stays visible.
    if (!signedInRef.current) setLoading(true);
    const { session: next, stale } = await fetchSessionPayload(true);
    if (!stale) {
      setSession(next);
      if (!next?.authenticated) setBranchList(noBranches);
    }
    setLoading(false);
  }, [fetchSessionPayload]);

  const apiFetch = useCallback(
    async <T,>(path: string, options: ApiFetchOptions = {}): Promise<ApiFetchResult<T>> => {
      // Screens of the demo read its own store or `DemoData`. Anything else stops here: the demo has no server.
      if (isDemoMode())
        throw new ApiProblemError(404, {
          title: "Not in the demo",
          detail: "The demo has no server.",
        });
      const method = (options.method ?? "GET").toUpperCase();
      const canCoalesce = SAFE_METHODS.has(method) && options.body === undefined;

      const cacheGeneration = readCacheRef.current?.generation ?? 0;
      const progress = new Progress();
      progress.follow(options.onPart);
      let waited = false;
      const execute = async (retriedCsrf: boolean, retriedAuth: boolean): Promise<ApiFetchResult<T>> => {
        if (!SAFE_METHODS.has(method) && !csrfStore.get()) {
          await fetchSessionPayload();
        }

        const headers = new Headers({ Accept: "application/json" });
        if (!SAFE_METHODS.has(method)) {
          const csrf = csrfStore.get();
          if (csrf) headers.set("X-CSRF-TOKEN", csrf);
        }
        const shown = shownSessionRef.current;
        if (shown?.authenticated && shown.branchId && !path.startsWith("/api/v1/auth/")) {
          headers.set(BRANCH_HEADER, shown.branchId);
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

        const timeoutSignal = timeLimit();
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
          // A write is never repeated by itself: its screen decides, with the same Idempotency-Key.
          const delay = SAFE_METHODS.has(method) && !waited ? retryDelay(response) : null;
          if (delay !== null) {
            waited = true;
            await new Promise((resolve) => setTimeout(resolve, delay));
            return execute(retriedCsrf, retriedAuth);
          }
          const problemError = await parseProblemResponse(response);
          if (
            response.status === 403 &&
            !SAFE_METHODS.has(method) &&
            !retriedCsrf &&
            problemError.problem.type?.includes("csrf-validation-failed")
          ) {
            const refreshed = await fetchSessionPayload(true);
            if (!refreshed.stale) setSession(refreshed.session);
            return execute(true, retriedAuth);
          }
          if (response.status === 409 && problemError.problem.type?.endsWith("/branch-changed")) {
            handleSessionMoved();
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
        const parsed = await readAnswer<T>(
          response,
          method === "GET" && path.includes("include=") ? progress.report : undefined,
        );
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
          unsavedInputRef.current?.clear();
          if (changesSessionIdentity(method, path)) {
            // Other tabs re-check their session and reload if the user or branch is no longer the one they show.
            try {
              sessionChannelRef.current?.postMessage("session-changed");
            } catch {
              // Channel closed (provider unmounting): the other tabs still re-check on focus.
            }
          }
        } else if (method === "GET" && isCacheablePath(path)) {
          readCacheRef.current?.set(path, { data: parsed, etag }, cacheGeneration);
        }
        return { data: parsed, etag };
      };

      if (!canCoalesce) {
        return execute(false, false);
      }

      if (method === "GET" && !options.fresh) {
        const cached = readCacheRef.current?.get<ApiFetchResult<T>>(path);
        if (cached) return cached;
      }

      const key = `${method}:${path}`;
      const existing = inFlightGetsRef.current.get(key);
      if (existing) {
        existing.progress.follow(options.onPart);
        return existing.answer as Promise<ApiFetchResult<T>>;
      }

      const coming = method === "GET" && !options.fresh ? startReadsRef.current?.coming(path) : undefined;
      const load = async (): Promise<ApiFetchResult<T>> => {
        coming?.progress.follow(progress.report);
        return ((await coming?.answer) as ApiFetchResult<T> | null | undefined) ?? execute(false, false);
      };
      const answer = (coming ? load() : execute(false, false)).finally(() => {
        if (inFlightGetsRef.current.get(key)?.answer === answer) inFlightGetsRef.current.delete(key);
      });
      inFlightGetsRef.current.set(key, { answer, progress });
      return answer;
    },
    [csrfStore, fetchSessionPayload, handleSessionMoved],
  );

  const peekFetch = useCallback(async <T,>(path: string, options: ApiFetchOptions = {}): Promise<ApiFetchResult<T>> => {
    const earlier =
      options.method === undefined && !options.fresh ? readCacheRef.current?.peek<ApiFetchResult<T>>(path) : undefined;
    if (!earlier) throw new Error("No earlier answer.");
    return earlier;
  }, []);

  const readsBranches = !isDemoMode() && session?.authenticated === true && !isHeldBack(session);
  const readBranches = useCallback(async (): Promise<BranchSummary[] | null> => {
    try {
      const { data } = await apiFetch<{ currentBranchId: string | null; items: BranchSummary[] }>("/api/v1/branches");
      return data.items;
    } catch {
      return null;
    }
  }, [apiFetch]);

  const refreshBranches = useCallback(async () => {
    if (!readsBranches) return;
    setBranchList((current) => (current.status === "error" ? { ...current, status: "loading" } : current));
    const ticket = ++branchListSeqRef.current;
    const items = await readBranches();
    if (ticket === branchListSeqRef.current) setBranchList(afterBranchRead(items));
  }, [readBranches, readsBranches]);

  const switchBranch = useCallback(
    async (nextBranchId: string, goTo?: string) => {
      if (isDemoMode()) return;
      await apiFetch("/api/v1/auth/switch-branch", {
        method: "POST",
        body: { branchId: nextBranchId },
      });
      if (goTo) pageNavigation.replace(goTo);
      else reloadForSessionChange();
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

  const sessionBranchId = session?.branchId;
  useEffect(() => {
    if (!readsBranches) return;
    const ticket = ++branchListSeqRef.current;
    void readBranches().then((items) => {
      if (ticket === branchListSeqRef.current) setBranchList(afterBranchRead(items));
    });
    return () => {
      branchListSeqRef.current += 1;
    };
  }, [readBranches, readsBranches, sessionBranchId]);

  // Cached reads belong to one user and branch: drop them whenever either changes (sign-in, sign-out, switch, expiry).
  // The app start filled the cache for exactly the scope it starts, so that one change keeps it.
  const cacheScope = cacheScopeOf(session);
  useEffect(() => {
    if (seededScopeRef.current !== cacheScope) readCacheRef.current?.clear();
    seededScopeRef.current = null;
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
    async (options?: { redirect?: boolean; everywhere?: boolean }) => {
      if (isDemoMode()) return;
      let logoutSucceeded = false;
      try {
        await apiFetch("/api/v1/auth/logout", {
          method: "POST",
          ...(options?.everywhere ? { body: { scope: "everywhere" } } : {}),
        });
        logoutSucceeded = true;
      } catch (cause) {
        // The other devices are still signed in, so this must not look done.
        if (options?.everywhere && !(cause instanceof ApiProblemError && cause.status === 401)) throw cause;
        // Ignore network/already-expired errors and clear client session state unconditionally
      }
      csrfStore.set(null);
      readCacheRef.current?.clear(true);
      signedInRef.current = false;
      setSession(null);
      setBranchList(noBranches);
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
        if (sessionIdentityChanged(shownSessionRef.current, next)) {
          // Another tab switched branch or signed in as someone else: this tab's screens and forms belong to the old
          // session, so leave them (or block saving) instead of letting a write land in the new branch.
          handleSessionMoved();
          return;
        }
        setSession(next);
        if (!next?.authenticated) setBranchList(noBranches);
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
      } else if (Date.now() - lastSessionCheckAtRef.current < SESSION_RECHECK_MS) {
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
        if (!["/", "/login", "/setup", "/invitation", "/offline", "/403", "/404"].includes(path)) {
          window.location.replace("/login");
        }
      }
    };

    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("popstate", onPopState);
    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);
    window.addEventListener("storage", onStorage);
    const unsavedInput = trackUnsavedInput(document);
    unsavedInputRef.current = unsavedInput;
    const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(SESSION_CHANNEL) : null;
    if (channel) channel.onmessage = () => syncSession(true);
    sessionChannelRef.current = channel;

    return () => {
      active = false;
      if (sessionChannelRef.current === channel) sessionChannelRef.current = null;
      channel?.close();
      unsavedInput.dispose();
      if (unsavedInputRef.current === unsavedInput) unsavedInputRef.current = null;
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
      window.removeEventListener("storage", onStorage);
    };
  }, [csrfStore, fetchSessionPayload, handleSessionMoved]);

  const value = useMemo<SessionContextValue>(
    () => ({
      loading,
      authenticated: Boolean(session?.authenticated),
      mustChangePassword: Boolean(session?.mustChangePassword),
      twoStepSetupRequired: Boolean(session?.twoStepSetupRequired),
      online,
      capacity,
      sessionMoved,
      reloadAfterSessionMove: reloadForSessionChange,
      user: session?.user ?? null,
      startPreferences,
      mfa: session?.mfa ?? null,
      branchId: session?.branchId ?? null,
      branchName: session?.branchName ?? null,
      branchCurrency: session?.branchCurrency ?? null,
      branchTimeZone: session?.branchTimeZone ?? null,
      branchClosed: session?.branchClosed ?? false,
      branches: branchList.items,
      branchesStatus: branchList.status,
      refreshSession,
      refreshBranches,
      switchBranch,
      createBranch,
      getCsrfToken,
      setCsrfToken,
      logout,
      apiFetch,
      peekFetch,
      apiClient,
    }),
    [
      loading,
      session,
      startPreferences,
      online,
      capacity,
      sessionMoved,
      branchList,
      refreshSession,
      refreshBranches,
      switchBranch,
      createBranch,
      getCsrfToken,
      setCsrfToken,
      logout,
      apiFetch,
      peekFetch,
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
