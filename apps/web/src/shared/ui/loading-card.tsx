import React from "react";
import { cn } from "../lib/utils";

const line = "block animate-pulse rounded-md bg-[var(--color-bg-subtle)] motion-reduce:animate-none";

/** Holds a record page's place while its one read is on the way, so the page does not jump when the answer is in. */
export function LoadingCard({ label, className }: { label: string; className?: string }) {
  return (
    <div role="status" className={cn("grid gap-6 @3xl:grid-cols-3", className)}>
      <span className="sr-only">Loading {label}…</span>
      {["@3xl:col-span-2", "hidden @3xl:block"].map((span) => (
        <div
          key={span}
          aria-hidden="true"
          className={cn("glass-panel rounded-2xl border border-[var(--color-border)] p-5", span)}
        >
          <span className={cn(line, "h-5 w-40")} />
          <span className={cn(line, "mt-6 h-4 w-full")} />
          <span className={cn(line, "mt-3 h-4 w-5/6")} />
          <span className={cn(line, "mt-3 h-4 w-2/3")} />
          <span className={cn(line, "mt-8 h-10 w-36")} />
        </div>
      ))}
    </div>
  );
}
