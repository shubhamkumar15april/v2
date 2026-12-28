"use client";

import { useRef } from "react";
import { isPeek } from "./read-cache";
import { ApiProblemError, type ApiFetch } from "@/shared/auth/session-context";

/**
 * A page as its sections see it: `K` is the list or record the page is about (the body of its own read), and the rest
 * is what that read was asked to `include`. A part is null when it was refused, left out or failed.
 */
export type PageRead<K extends string, B extends { included?: object }> = Record<K, B> &
  Omit<NonNullable<B["included"]>, "unavailable">;

type Feeds<W> = Exclude<keyof W, "unavailable">;
type FeedOf<W, K extends keyof W> = NonNullable<W[K]>;

interface FeedOptions {
  /** The list or record the page is about: it reports the opening request's error, and its search and filters are in the URL. */
  main?: boolean;
}

/** Answers that sending more requests would not improve: signed out, refused, not there, stale branch, throttled, paused. */
const FINAL = new Set([401, 403, 404, 409, 429, 503]);

/** The page's own body, as its read gives it without `include`. */
function ownBody(answer: { included?: unknown }): unknown {
  const body = { ...answer };
  delete body.included;
  return body;
}

export interface ScreenRead<W> {
  /**
   * The read of one section. The first time, it takes its part of the page's one opening request; afterwards (a retry,
   * a reload after a write, another filter) it calls the section's own operation.
   */
  feed: <K extends Feeds<W>>(
    key: K,
    single: (apiFetch: ApiFetch) => Promise<FeedOf<W, K>>,
    options?: FeedOptions,
  ) => (apiFetch: ApiFetch) => Promise<FeedOf<W, K>>;
  /** `feed` for a list read page by page: only its first page comes from the opening request. */
  pages: <K extends Feeds<W>>(
    key: K,
    readPage: (apiFetch: ApiFetch, cursor: string | null) => Promise<FeedOf<W, K>>,
    options?: FeedOptions,
  ) => (apiFetch: ApiFetch, cursor?: string | null) => Promise<FeedOf<W, K>>;
}

/**
 * One request to open a page (docs/architecture/loading-strategy.md). Every section asks for the same opening read;
 * `apiFetch` sends identical reads that are in flight once, so the sections stay independent `useApiRead`s: each has
 * its own loading, error and retry. A section whose feed is missing falls back to its own operation.
 *
 * `url` is the page's own read with its current search, filters and `include` list. The one in use when the first
 * section reads is the opening request; once the main list's filters differ from it, that request no longer answers the
 * list. `page` names the read's own body among the sections; without it the answer already has one property per section.
 */
export function useScreenRead<W extends object>(url: string, page?: Feeds<W>): ScreenRead<W> {
  const opening = useRef<string | null>(null);
  const used = useRef(new Set<PropertyKey>());

  const partOf = (answer: W & { included?: Partial<W> }, key: Feeds<W>): unknown =>
    page === undefined ? answer[key] : key === page ? ownBody(answer) : answer.included?.[key];

  const feed: ScreenRead<W>["feed"] =
    (key, single, { main = false } = {}) =>
    async (apiFetch) => {
      if (isPeek(apiFetch)) {
        // Only shows what an earlier visit left: the opening request is still to come and is not used up by this.
        if (used.current.has(key) || (main && opening.current !== null && url !== opening.current)) {
          return single(apiFetch);
        }
        const { data: earlier } = await apiFetch<W & { included?: Partial<W> }>(url);
        const shown = partOf(earlier, key);
        return shown != null ? (shown as FeedOf<W, typeof key>) : single(apiFetch);
      }
      opening.current ??= url;
      if (used.current.has(key) || (main && url !== opening.current)) {
        used.current.add(key);
        return single(apiFetch);
      }
      try {
        const { data: answer } = await apiFetch<W & { included?: Partial<W> }>(opening.current);
        used.current.add(key);
        const part = partOf(answer, key);
        if (part != null) return part as FeedOf<W, typeof key>;
      } catch (cause) {
        // The other sections may still work without the list that failed.
        if (main || (cause instanceof ApiProblemError && FINAL.has(cause.status))) throw cause;
        used.current.add(key);
      }
      return single(apiFetch);
    };

  const pages: ScreenRead<W>["pages"] =
    (key, readPage, options) =>
    (apiFetch, cursor = null) =>
      cursor ? readPage(apiFetch, cursor) : feed(key, (api) => readPage(api, null), options)(apiFetch);

  return { feed, pages };
}
