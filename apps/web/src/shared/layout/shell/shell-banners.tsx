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
      className="flex flex-wrap items-center justify-center gap-3 border-b border-[var(--color-warning)]/25 bg-[var(--color-warning-bg)] px-4 py-1.5 text-xs font-medium text-[var(--color-warning-text)] lg:mt-3 lg:rounded-xl lg:border"
    >
      <span>Demo — fictional data. Nothing here is saved to a real system.</span>
      <label className="inline-flex items-center gap-1.5">
        <span>Role:</span>
        <select
          aria-label="Demo role"
          value={demoStore.state.activeRole}
          onChange={(e) => demoStore.setActiveRole(e.target.value as Role)}
          className="field field-sm"
        >
          <option value="owner">Owner</option>
          <option value="manager">Manager</option>
          <option value="reception">Reception</option>
        </select>
      </label>
      <button
        type="button"
        onClick={demoStore.resetDemo}
        className="inline-flex items-center gap-1 rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 py-0.5 font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
      >
        <RotateCcw className="h-3 w-3" aria-hidden="true" />
        <span>Reset demo</span>
      </button>
    </div>
  );
}

/** Screen-level role check failed (route-access.ts). The server still authorises every call. */
export function RouteForbidden({ role, homeHref }: { role: string | null; homeHref: string }) {
  return (
    <section
      aria-labelledby="route-forbidden-title"
      className="mx-auto max-w-lg rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-6"
    >
      <h1 id="route-forbidden-title" className="font-display text-lg font-bold">
        You don&apos;t have access to this page
      </h1>
      <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
        Your role ({role ?? "signed out"}) can&apos;t open this page. Ask an owner if you need it.
      </p>
      <Link
        href={homeHref}
        className="mt-4 inline-flex min-h-10 items-center rounded-lg bg-[var(--color-accent)] px-4 text-sm font-semibold text-[var(--color-accent-ink)] hover:bg-[var(--color-accent-hover)]"
      >
        Go to home
      </Link>
    </section>
  );
}
