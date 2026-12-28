"use client";

import React, { useState } from "react";
import type { ApiPage, ApiPagedRead } from "../api/use-api-read";
import { cn } from "../lib/utils";
import { Button } from "./button";

/**
 * The end of every list: how much of it is on screen, and the button for the next part. The API reads lists by
 * cursor and gives no total, so a page number would be a guess; `total` is for lists that are complete in the browser.
 */
export function ListFooter({
  shown,
  total,
  hasMore,
  loading = false,
  error,
  onMore,
  label,
  className,
}: {
  shown: number;
  total?: number;
  hasMore: boolean;
  loading?: boolean;
  error?: string | null;
  onMore: () => void;
  /** Button text, such as "Load more invoices". */
  label: string;
  className?: string;
}) {
  if (shown === 0 && !hasMore) return null;
  const count = hasMore
    ? total === undefined
      ? `First ${shown} shown`
      : `${shown} of ${total} shown`
    : shown === 1
      ? "1 result"
      : `All ${shown} shown`;
  return (
    <div
      className={cn(
        "flex min-h-10 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-[var(--color-border)] pt-3 text-xs text-[var(--color-text-secondary)]",
        className,
      )}
    >
      <p aria-live="polite" className="tabular-nums">
        {count}
      </p>
      {error ? (
        <p role="alert" className="text-[var(--color-danger-text)]">
          {error}
        </p>
      ) : null}
      {hasMore ? (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          loading={loading}
          onClick={onMore}
          className="max-sm:w-full"
        >
          {label}
        </Button>
      ) : null}
    </div>
  );
}

/**
 * `ListFooter` for a `useApiPages` list; a failed page keeps the rows already shown and can be tried again. Without
 * `count` it is there only while there is more, for a short list inside another card.
 */
export function LoadMore({
  read,
  label,
  count,
  className,
}: {
  read: Pick<ApiPagedRead<ApiPage<unknown>>, "items" | "hasMore" | "loadingMore" | "moreError" | "loadMore">;
  /** Button text, such as "Load more invoices". */
  label: string;
  /** Rows on screen; also says so once the whole list is there. */
  count?: number;
  className?: string;
}) {
  if (!read.hasMore && count === undefined) return null;
  return (
    <ListFooter
      shown={count ?? read.items.length}
      hasMore={read.hasMore}
      loading={read.loadingMore}
      error={read.moreError}
      onMore={() => void read.loadMore()}
      label={label}
      className={className}
    />
  );
}

/** Shows a list that is already in the browser a part at a time, with the props its `ListFooter` needs. */
export function useShownRows<Row>(rows: readonly Row[], step: number) {
  const [extra, setExtra] = useState(0);
  const shown = rows.slice(0, step + extra);
  return {
    rows: shown,
    footer: {
      shown: shown.length,
      total: rows.length,
      hasMore: shown.length < rows.length,
      onMore: () => setExtra((current) => current + step),
    },
  };
}
