import React from "react";
import { cn } from "../lib/utils";

/** One grey bar or box where something will be. Give it the size of what it stands for. Styles: `.skeleton`, globals.css. */
export function Skeleton({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cn("skeleton", className)} />;
}

const spoken = (label: string) => <span className="sr-only">Loading {label}…</span>;

/** A few lines of text on their way, inside a card or a section that is already there. */
export function SkeletonLines({
  label,
  lines = 3,
  className,
}: {
  /** What is loading, as in "Loading {label}…"; only screen readers hear it. */
  label: string;
  lines?: number;
  className?: string;
}) {
  return (
    <div role="status" className={cn("space-y-3 py-1", className)}>
      {spoken(label)}
      {Array.from({ length: lines }, (_, n) => (
        <Skeleton key={n} className={cn("h-4", ["w-full", "w-5/6", "w-2/3"][n % 3])} />
      ))}
    </div>
  );
}

const NAME_WIDTHS = ["w-32", "w-44", "w-36", "w-28"];

/** A table or list on its way: rows as tall as the real ones, so the page does not jump when they arrive. */
export function SkeletonRows({
  label,
  rows = 6,
  avatar = false,
  className,
}: {
  label: string;
  rows?: number;
  avatar?: boolean;
  className?: string;
}) {
  return (
    <div role="status" className={cn("divide-y divide-[var(--color-border)]", className)}>
      {spoken(label)}
      {Array.from({ length: rows }, (_, n) => (
        <div key={n} aria-hidden="true" className="flex h-13 items-center gap-4 px-3">
          {avatar ? <Skeleton className="h-8 w-8 shrink-0 rounded-full" /> : null}
          <span className="min-w-0 flex-1">
            <Skeleton className={cn("h-4 max-w-full", NAME_WIDTHS[n % NAME_WIDTHS.length])} />
          </span>
          <span className="hidden flex-1 @xl:block">
            <Skeleton className="h-4 w-24" />
          </span>
          <Skeleton className="h-5 w-16 shrink-0 rounded-full" />
        </div>
      ))}
    </div>
  );
}

/** A figure in a `SummaryCard` or another stat, as tall as the number that replaces it. */
export function SkeletonFigure() {
  return (
    <>
      <span className="sr-only">Loading…</span>
      <Skeleton className="my-1.5 h-5 w-16" />
    </>
  );
}

const box = "glass-panel rounded-2xl border border-[var(--color-border)]";

/** A strip of figures on its way. Decoration only: put it beside something that says what is loading. */
export function SkeletonStats({ stats = 4 }: { stats?: number }) {
  return (
    <div aria-hidden="true" className="stat-strip grid-cols-2 @4xl:grid-cols-4">
      {Array.from({ length: stats }, (_, n) => (
        <div key={n} className={cn(box, "p-4")}>
          <Skeleton className="my-0.5 h-4 w-24 max-w-full" />
          <Skeleton className="mt-3 h-6 w-20" />
          <Skeleton className="mt-2.5 h-3 w-28 max-w-full" />
        </div>
      ))}
    </div>
  );
}

/** Cards side by side on their way. `className` sets the columns, like the grid that replaces it. */
export function SkeletonCards({
  label,
  cards = 3,
  lines = 3,
  stats = 0,
  className = "@3xl:grid-cols-2 @7xl:grid-cols-3",
}: {
  label: string;
  cards?: number;
  /** Lines of text in each card. */
  lines?: number;
  /** Figures in a strip above the cards. */
  stats?: number;
  className?: string;
}) {
  return (
    <div role="status" className="space-y-5">
      {spoken(label)}
      {stats ? <SkeletonStats stats={stats} /> : null}
      <div aria-hidden="true" className={cn("grid gap-5", className)}>
        {Array.from({ length: cards }, (_, n) => (
          <div key={n} className={cn(box, "space-y-3.5 p-5")}>
            <Skeleton className="mb-5 h-5 w-36 max-w-full" />
            {Array.from({ length: lines }, (_, line) => (
              <Skeleton key={line} className={cn("h-4", ["w-full", "w-5/6", "w-2/3"][line % 3])} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/** A whole page on its way: its title, then its list. */
export function PageSkeleton({ label }: { label: string }) {
  return (
    <div role="status" className="@container space-y-6">
      {spoken(label)}
      <div aria-hidden="true" className="space-y-2">
        <Skeleton className="h-8 w-44" />
        <Skeleton className="h-4 w-64 max-w-full" />
      </div>
      <div aria-hidden="true" className="glass-panel rounded-2xl border border-[var(--color-border)] p-5">
        <Skeleton className="h-10 w-full max-w-md" />
        <div className="mt-4 divide-y divide-[var(--color-border)]">
          {NAME_WIDTHS.map((width) => (
            <div key={width} className="flex h-13 items-center gap-4">
              <Skeleton className={cn("h-4", width)} />
              <Skeleton className="ml-auto h-5 w-16 rounded-full" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
