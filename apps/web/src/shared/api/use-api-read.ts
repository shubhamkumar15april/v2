"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiProblemError, useSession, type ApiFetch } from "@/shared/auth/session-context";
import { isDemoMode } from "@/shared/config/mode";

export interface ApiRead<T> {
  /** What the server returned; null before the first answer and when the read failed. */
  data: T | null;
  /** Nothing to show for the current key yet. */
  loading: boolean;
  /** `data` is on screen while a newer copy loads. */
  refreshing: boolean;
  error: string | null;
  /** Reads again after a write or a failure. While the read is off, the next opening starts from the server. */
  reload: () => Promise<void>;
}

interface Settled<T> {
  key: string;
  data: T | null;
  error: string | null;
}

interface ReadOptions {
  /** Keep the last answer on screen (with `loading` set) while a new search or filter loads. */
  keepPrevious?: boolean;
}

/**
 * One independent read of a screen section (docs/architecture/loading-strategy.md).
 *
 * `key` names what is read, filters included; `null` means "not needed yet" (closed tab, disabled feature) and sends
 * nothing. A key is read once and kept while the component lives, also when it is switched off and on again. Answers
 * that arrive after the key changed or the component left are ignored. Off in demo mode and when signed out.
 */
export function useApiRead<T>(
  key: string | null,
  read: (apiFetch: ApiFetch) => Promise<T>,
  fallbackMessage: string,
  options: ReadOptions = {},
): ApiRead<T> {
  const state = useReadState(key, read, fallbackMessage, options);
  return {
    data: state.data,
    loading: state.loading,
    refreshing: state.refreshing,
    error: state.error,
    reload: state.reload,
  };
}

function useReadState<T>(
  key: string | null,
  read: (apiFetch: ApiFetch) => Promise<T>,
  fallbackMessage: string,
  { keepPrevious = false }: ReadOptions,
) {
  const { apiFetch, authenticated, branchId } = useSession();
  const target = key !== null && authenticated && !isDemoMode() ? `${branchId ?? ""}|${key}` : null;
  const [settled, setSettled] = useState<Settled<T> | null>(null);
  const [reloading, setReloading] = useState(false);
  const latest = useRef({ apiFetch, read, fallbackMessage });
  const sequence = useRef(0);
  const loadedKey = useRef<string | null>(null);

  useEffect(() => {
    latest.current = { apiFetch, read, fallbackMessage };
  });

  const run = useCallback(async (runKey: string) => {
    const ticket = ++sequence.current;
    try {
      const data = await latest.current.read(latest.current.apiFetch);
      if (ticket !== sequence.current) return;
      loadedKey.current = runKey;
      setSettled({ key: runKey, data, error: null });
    } catch (cause) {
      if (ticket !== sequence.current) return;
      const error = cause instanceof ApiProblemError ? cause.message : latest.current.fallbackMessage;
      setSettled((current) => ({ key: runKey, data: current?.key === runKey ? current.data : null, error }));
    }
    setReloading(false);
  }, []);

  useEffect(() => {
    if (target === null || loadedKey.current === target) return;
    void run(target);
    return () => {
      sequence.current += 1;
    };
  }, [run, target]);

  const reload = useCallback(async () => {
    loadedKey.current = null;
    if (target === null) {
      setSettled(null);
      return;
    }
    setReloading(true);
    await run(target);
  }, [run, target]);

  const update = useCallback((change: (data: T) => T) => {
    setSettled((current) => (current?.data != null ? { ...current, data: change(current.data) } : current));
  }, []);

  const matches = target !== null && settled?.key === target;
  const data = target !== null && (matches || keepPrevious) ? (settled?.data ?? null) : null;
  const loading = target !== null && (!matches || (reloading && data === null));
  return {
    data,
    loading,
    refreshing: matches && reloading && data !== null,
    error: matches && !loading ? (settled?.error ?? null) : null,
    reload,
    update,
  };
}

export interface ApiPage<Row> {
  items: Row[];
  nextCursor?: string | null;
}

export interface ApiPagedRead<Page extends ApiPage<unknown>> extends ApiRead<Page> {
  /** Rows loaded so far; empty until the first page arrives (check `data` to tell "none" from "not loaded"). */
  items: Page["items"];
  hasMore: boolean;
  loadingMore: boolean;
  moreError: string | null;
  loadMore: () => Promise<void>;
}

/** `useApiRead` for a keyset list: the first page, then "Load more". Other fields stay those of the first page. */
export function useApiPages<Page extends ApiPage<unknown>>(
  key: string | null,
  readPage: (apiFetch: ApiFetch, cursor: string | null) => Promise<Page>,
  fallbackMessage: string,
  options: ReadOptions = {},
): ApiPagedRead<Page> {
  const { apiFetch } = useSession();
  const { data, loading, refreshing, error, reload, update } = useReadState<Page>(
    key,
    (fetchApi) => readPage(fetchApi, null),
    fallbackMessage,
    options,
  );
  const cursor = data?.nextCursor ?? null;
  // Both name the cursor they belong to, so they stop applying once the list moves on.
  const [pending, setPending] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ cursor: string; message: string } | null>(null);

  const loadMore = async () => {
    if (!cursor || loading || pending === cursor) return;
    setPending(cursor);
    setFailed(null);
    try {
      const page = await readPage(apiFetch, cursor);
      // A new search or a reload replaced the list meanwhile: its rows do not continue from this cursor.
      update((current) =>
        current.nextCursor === cursor
          ? { ...current, items: [...current.items, ...page.items], nextCursor: page.nextCursor ?? null }
          : current,
      );
    } catch (cause) {
      setFailed({ cursor, message: cause instanceof ApiProblemError ? cause.message : fallbackMessage });
    } finally {
      setPending((current) => (current === cursor ? null : current));
    }
  };

  return {
    data,
    loading,
    refreshing,
    error,
    reload,
    items: data?.items ?? [],
    hasMore: cursor !== null && !loading,
    loadingMore: cursor !== null && pending === cursor,
    moreError: failed !== null && failed.cursor === cursor ? failed.message : null,
    loadMore,
  };
}
