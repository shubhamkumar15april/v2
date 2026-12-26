"use client";

import React, { useRef } from "react";
import type { ApiPage, ApiPagedRead, ApiRead } from "../api/use-api-read";
import { cn } from "../lib/utils";
import { Button } from "./button";

/**
 * Shows one `useApiRead` result with its own loading and error state, so a failed request leaves the rest of the page
 * working. The wrapper stays mounted and takes focus on "Try again": the button it replaces would lose it.
 * Size `placeholderClassName` like the content to avoid a layout jump.
 */
export function ReadSection<T>({
  read,
  label,
  children,
  className,
  placeholderClassName = "min-h-24",
}: {
  read: Pick<ApiRead<T>, "data" | "loading" | "refreshing" | "error" | "reload">;
  /** What is loading, as in "Loading {label}…". */
  label: string;
  children: (data: T) => React.ReactNode;
  className?: string;
  placeholderClassName?: string;
}) {
  const wrapper = useRef<HTMLDivElement>(null);
  const retry = () => {
    wrapper.current?.focus();
    void read.reload();
  };
  const busy = read.loading || read.refreshing;
  return (
    <div ref={wrapper} tabIndex={-1} aria-busy={busy} className={cn("outline-none", className)}>
      {read.error ? (
        <div
          role="alert"
          className={cn(
            "flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-xs",
            read.data !== null && "mb-3",
          )}
        >
          <span className="text-[var(--color-danger-text)]">
            {read.data === null ? null : <span className="font-semibold">Not up to date. </span>}
            {read.error}
          </span>
          <Button type="button" variant="secondary" size="sm" onClick={retry}>
            Try again<span className="sr-only">: {label}</span>
          </Button>
        </div>
      ) : null}
      {read.data === null ? (
        read.loading ? (
          <p
            role="status"
            className={cn(
              "flex items-center justify-center text-xs text-[var(--color-text-secondary)]",
              placeholderClassName,
            )}
          >
            Loading {label}…
          </p>
        ) : null
      ) : (
        <>
          <span role="status" className="sr-only">
            {busy ? `Updating ${label}…` : ""}
          </span>
          <div className={cn("transition-opacity", read.loading && "opacity-60")}>{children(read.data)}</div>
        </>
      )}
    </div>
  );
}

/** "Load more" for a `useApiPages` list; a failed page keeps the rows already shown and can be tried again. */
export function LoadMore({
  read,
  label,
  className,
}: {
  read: Pick<ApiPagedRead<ApiPage<unknown>>, "hasMore" | "loadingMore" | "moreError" | "loadMore">;
  /** Button text, such as "Load more invoices". */
  label: string;
  className?: string;
}) {
  if (!read.hasMore) return null;
  return (
    <div
      className={cn("flex flex-col items-center gap-2 border-t border-[var(--color-border)] pt-3 text-xs", className)}
    >
      {read.moreError ? (
        <p role="alert" className="text-[var(--color-danger-text)]">
          {read.moreError}
        </p>
      ) : null}
      <Button
        type="button"
        variant="secondary"
        size="sm"
        loading={read.loadingMore}
        onClick={() => void read.loadMore()}
      >
        {label}
      </Button>
    </div>
  );
}
