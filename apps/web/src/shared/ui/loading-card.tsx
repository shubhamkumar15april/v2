import React from "react";
import { cn } from "../lib/utils";
import { Skeleton, SkeletonStats } from "./skeleton";

/** Holds a record page's place while its one read is on the way, so the page does not jump when the answer is in. */
export function LoadingCard({
  label,
  stats = 0,
  className,
}: {
  label: string;
  /** Figures in a strip above the cards. */
  stats?: number;
  className?: string;
}) {
  return (
    <div role="status" className={cn("space-y-6", className)}>
      <span className="sr-only">Loading {label}…</span>
      {stats ? <SkeletonStats stats={stats} /> : null}
      <div className="grid gap-6 @3xl:grid-cols-3">
        {["@3xl:col-span-2", "hidden @3xl:block"].map((span) => (
          <div
            key={span}
            aria-hidden="true"
            className={cn("glass-panel rounded-2xl border border-[var(--color-border)] p-5", span)}
          >
            <Skeleton className="h-5 w-40" />
            <Skeleton className="mt-6 h-4 w-full" />
            <Skeleton className="mt-3 h-4 w-5/6" />
            <Skeleton className="mt-3 h-4 w-2/3" />
            <Skeleton className="mt-8 h-10 w-36" />
          </div>
        ))}
      </div>
    </div>
  );
}
