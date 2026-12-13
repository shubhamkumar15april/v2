import React from "react";

export default function Loading() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading page" className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div className="h-8 w-44 animate-pulse rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)]" />
        <span className="text-xs font-medium text-[var(--color-text-secondary)]">Loading view...</span>
      </div>
      <div className="grid gap-6 md:grid-cols-2">
        <div className="h-44 animate-pulse rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-surface)]" />
        <div className="h-44 animate-pulse rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-surface)]" />
      </div>
    </div>
  );
}
