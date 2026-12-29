"use client";

import React from "react";
import Link from "next/link";
import { RotateCcw, WifiOff } from "lucide-react";
import { useDemoStore } from "@/demo/demo-store";
import type { Role } from "@/demo/types";

/** Full-width alert shown above every layout while the browser is offline. */
export function OfflineBanner() {
  return (
    <div
      role="alert"
      className="flex items-center justify-center gap-2 border-b border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] px-4 py-2 text-xs font-semibold text-[var(--color-danger-text)]"
    >
      <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>You are offline. This action needs a connection.</span>
    </div>
  );
}

/** Shown when the service worker has a newer build waiting. */
export function UpdateBanner({ onApply }: { onApply: () => void }) {
  return (
    <div
      role="status"
      className="flex items-center justify-center gap-3 border-b border-[var(--color-border)] bg-[var(--color-bg-surface)] px-4 py-2 text-xs"
    >
      <span>A new version of Forge is ready.</span>
      <button type="button" onClick={onApply} className="font-semibold text-[var(--color-accent-text)] underline">
        Reload to update
      </button>
    </div>
  );
}

/** Demo mode strip: fictional-data notice, role switcher and reset. */
export function DemoBanner() {
  const demoStore = useDemoStore();
  return (
    <div
      role="status"
      className="flex items-center gap-2 px-4 py-1.5 text-xs font-medium text-[var(--color-text-on-canvas)] sm:gap-3 sm:px-6 lg:px-1 lg:pt-3 lg:pb-0"
    >
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--color-warning)]" aria-hidden="true" />
        <span className="truncate">
          Demo — fictional data. <span className="max-sm:sr-only">Nothing here is saved to a real system.</span>
        </span>
      </span>
      <label className="inline-flex items-center gap-1.5">
        <span className="sr-only sm:not-sr-only">Role</span>
        <select
          aria-label="Demo role"
          value={demoStore.state.activeRole}
          onChange={(e) => demoStore.setActiveRole(e.target.value as Role)}
          className="field field-sm lg:min-h-8 lg:text-xs"
        >
          <option value="org_head">Organization Head</option>
          <option value="owner">Owner</option>
          <option value="manager">Manager</option>
          <option value="reception">Receptionist</option>
        </select>
      </label>
      <button
        type="button"
        onClick={demoStore.resetDemo}
        title="Reset demo"
        className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 font-medium sm:min-h-10 lg:min-h-8 text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
      >
        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
        <span className="sr-only sm:not-sr-only">Reset demo</span>
      </button>
    </div>
  );
}

/** Screen-level role check failed (route-access.ts). The server still authorises every call. */
export function RouteForbidden({ homeHref }: { homeHref: string }) {
  return (
    <section
      aria-labelledby="route-forbidden-title"
      className="mx-auto max-w-lg rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-6"
    >
      <h1 id="route-forbidden-title" className="font-display text-lg font-bold">
        You don&apos;t have access to this page
      </h1>
      <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
        Your role in this branch can&apos;t open this page. Ask an owner if you need it.
      </p>
      <Link
        href={homeHref}
        className="mt-4 inline-flex min-h-10 items-center rounded-lg accent-button px-4 text-sm font-semibold"
      >
        Go to home
      </Link>
    </section>
  );
}
