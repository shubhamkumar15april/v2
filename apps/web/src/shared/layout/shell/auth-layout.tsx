"use client";

import React from "react";
import Link from "next/link";
import { Monitor, Moon, Sun } from "lucide-react";
import { isDemoMode } from "../../config/mode";
import { useTheme, type ForgeThemeMode } from "../../theme/theme-context";
import { OfflineBanner } from "./shell-banners";

/** The slim frame for sign-in, setup and signed-out error pages: brand, theme picker and mode badge only. */
export function AuthLayout({
  authenticated,
  homeHref,
  online,
  workspaceName,
  children,
}: {
  authenticated: boolean;
  homeHref: string;
  online: boolean;
  workspaceName: string;
  children: React.ReactNode;
}) {
  const demo = isDemoMode();
  const { mode: themeMode, setMode: setThemeMode } = useTheme();
  const ThemeIcon = themeMode === "light" ? Sun : themeMode === "dark" ? Moon : Monitor;

  return (
    <div className="flex min-h-screen flex-col text-[var(--color-text-primary)]">
      {!online ? <OfflineBanner /> : null}

      <header className="border-b border-[var(--color-border)] glass-navigation glass-edgeless px-4 py-3 sm:px-6">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3">
          <Link href={authenticated ? homeHref : "/login"} className="flex items-center gap-2.5">
            <span className="font-display flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--color-accent)]/40 bg-[var(--color-accent-soft)] text-base font-extrabold text-[var(--color-text-primary)]">
              f<span className="text-[var(--color-accent-text)]">.</span>
            </span>
            <div>
              <p className="font-display text-base leading-none font-extrabold tracking-tight">
                forge<span className="text-[var(--color-accent-text)]">.</span>
              </p>
              <p className="mt-0.5 text-[11px] font-medium text-[var(--color-text-secondary)]">BUSINESS, IN MOTION</p>
            </div>
          </Link>

          <div className="flex items-center gap-2 text-xs">
            <label className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 py-1 text-[var(--color-text-primary)]">
              <ThemeIcon className="h-3.5 w-3.5 text-[var(--color-text-secondary)]" aria-hidden="true" />
              <select
                aria-label="Theme preference"
                value={themeMode}
                onChange={(e) => setThemeMode(e.target.value as ForgeThemeMode)}
                className="bg-transparent text-xs font-medium text-[var(--color-text-primary)] focus:outline-none"
              >
                <option value="dark">Dark</option>
                <option value="light">Light</option>
                <option value="system">System</option>
              </select>
            </label>
            <span className="rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wider uppercase">
              {demo ? "DEMO" : "SERVER"}
            </span>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full min-w-0 max-w-5xl flex-1 flex-col justify-center px-4 py-8 sm:px-6">
        {children}
      </main>

      <footer className="border-t border-[var(--color-border)] px-4 py-3 text-center text-[11px] text-[var(--color-text-secondary)]">
        {workspaceName} · Single-origin secure session
      </footer>
    </div>
  );
}
