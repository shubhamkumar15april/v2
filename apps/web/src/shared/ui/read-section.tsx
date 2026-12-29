"use client";

import React, { useRef } from "react";
import type { ApiRead } from "../api/use-api-read";
import { cn } from "../lib/utils";
import { Button } from "./button";
import { SkeletonLines, SkeletonRows } from "./skeleton";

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
  rows,
  avatars = false,
  placeholder,
}: {
  read: Pick<ApiRead<T>, "data" | "loading" | "refreshing" | "error" | "reload">;
  /** What is loading, as in "Loading {label}…". */
  label: string;
  children: (data: T) => React.ReactNode;
  className?: string;
  placeholderClassName?: string;
  /** For a table or list: how many grey rows hold its place. Without it, a few lines do. */
  rows?: number;
  /** The rows start with a photo or initials. */
  avatars?: boolean;
  /** For anything else, such as cards: what holds the place, from skeleton.tsx. It says what is loading itself. */
  placeholder?: React.ReactNode;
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
          placeholder ? (
            placeholder
          ) : rows ? (
            <SkeletonRows label={label} rows={rows} avatar={avatars} className={placeholderClassName} />
          ) : (
            <SkeletonLines label={label} className={placeholderClassName} />
          )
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

/** Lives in list-footer.tsx; most screens take both from here. */
export { LoadMore } from "./list-footer";
