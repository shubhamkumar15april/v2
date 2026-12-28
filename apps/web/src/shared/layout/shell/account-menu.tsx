"use client";

import React from "react";
import { LogOut, Monitor, Moon, Sun } from "lucide-react";
import { useSession } from "../../auth/session-context";
import { isDemoMode } from "../../config/mode";
import { useTheme } from "../../theme/theme-context";
import { cn } from "../../lib/utils";

/** Desktop header, right: who is signed in, the theme switch and sign-out. Settings has one entry, the gear beside it. */
export function AccountMenu({
  open,
  onToggle,
  initials,
  name,
  sub,
  onSignOut,
}: {
  open: boolean;
  onToggle: () => void;
  initials: string;
  name: string;
  sub: string;
  onSignOut: () => Promise<void>;
}) {
  const demo = isDemoMode();
  const { authenticated } = useSession();
  const { mode: themeMode, setMode: setThemeMode } = useTheme();

  return (
    <div className="relative">
      <button
        type="button"
        aria-label="Account menu"
        aria-expanded={open}
        onClick={onToggle}
        className="inline-flex h-9 w-9 items-center justify-center rounded-full"
      >
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--color-bg-hover)] text-xs font-semibold text-[var(--color-text-primary)]">
          {initials}
        </span>
      </button>

      {open ? (
        <div className="absolute right-0 z-50 mt-2 max-h-[calc(100vh-5rem)] w-76 overflow-y-auto rounded-2xl border border-[var(--color-border-strong)] glass-popover p-2.5">
          <div className="flex items-center gap-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 py-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--color-accent)] text-xs font-bold text-[var(--color-accent-ink)]">
                {initials}
              </span>
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-[var(--color-text-primary)]">{name}</p>
                <p className="truncate text-[11px] text-[var(--color-text-secondary)] capitalize">{sub}</p>
              </div>
            </div>
          </div>

          <div
            className="mt-2 grid grid-cols-3 gap-1 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-1"
            role="group"
            aria-label="Color theme"
          >
            {(
              [
                { id: "dark" as const, label: "Dark", Icon: Moon },
                { id: "light" as const, label: "Light", Icon: Sun },
                { id: "system" as const, label: "System", Icon: Monitor },
              ] as const
            ).map(({ id, label, Icon }) => {
              const active = themeMode === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setThemeMode(id)}
                  className={cn(
                    "inline-flex items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-medium transition-colors",
                    active
                      ? "bg-[var(--color-accent)] text-[var(--color-accent-ink)]"
                      : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]",
                  )}
                >
                  <Icon className="h-3 w-3" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          {!demo && authenticated ? (
            <>
              <div className="my-2 border-t border-[var(--color-border)]" />
              <button
                type="button"
                onClick={onSignOut}
                className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-xs font-medium text-[var(--color-danger-text)] hover:bg-[var(--color-danger-bg)]/60"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Logout</span>
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
