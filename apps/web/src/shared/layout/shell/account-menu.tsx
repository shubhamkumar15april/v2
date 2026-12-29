"use client";

import React from "react";
import Link from "next/link";
import { LogOut, Monitor, Moon, Sun, UserRound } from "lucide-react";
import { useSession } from "../../auth/session-context";
import { isDemoMode } from "../../config/mode";
import { useTheme } from "../../theme/theme-context";
import { Menu, MenuContent, MenuItem, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuTrigger } from "../../ui/menu";

const THEMES = [
  { id: "dark", label: "Dark", Icon: Moon },
  { id: "light", label: "Light", Icon: Sun },
  { id: "system", label: "System", Icon: Monitor },
] as const;

/** The themes sit side by side, so left and right move between them too. */
const moveSideways = (e: React.KeyboardEvent<HTMLElement>) => {
  const { nextElementSibling: next, previousElementSibling: previous } = e.currentTarget;
  const to = e.key === "ArrowRight" ? next : e.key === "ArrowLeft" ? previous : null;
  if (to instanceof HTMLElement) to.focus();
};

/** Desktop header, right: who is signed in, the theme switch, My account and sign-out. Settings has one entry, the gear beside it. */
export function AccountMenu({
  onOpenChange,
  initials,
  name,
  sub,
  onSignOut,
}: {
  onOpenChange: (open: boolean) => void;
  initials: string;
  name: string;
  sub: string;
  onSignOut: () => Promise<void>;
}) {
  const demo = isDemoMode();
  const { authenticated } = useSession();
  const { mode: themeMode, setMode: setThemeMode } = useTheme();

  return (
    <Menu onOpenChange={onOpenChange}>
      <MenuTrigger>
        <button
          type="button"
          aria-label="Account menu"
          className="inline-flex h-9 w-9 items-center justify-center rounded-full data-[state=open]:ring-2 data-[state=open]:ring-[var(--color-accent)]/60"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--color-bg-hover)] text-xs font-semibold text-[var(--color-text-primary)]">
            {initials}
          </span>
        </button>
      </MenuTrigger>
      <MenuContent align="end" className="w-76">
        <div className="flex min-w-0 items-center gap-2.5 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 py-2">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--color-accent)] text-xs font-bold text-[var(--color-accent-ink)]">
            {initials}
          </span>
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold">{name}</p>
            <p className="truncate text-[11px] text-[var(--color-text-secondary)] capitalize">{sub}</p>
          </div>
        </div>

        <MenuRadioGroup
          aria-label="Color theme"
          value={themeMode}
          onValueChange={(next) => {
            const theme = THEMES.find((t) => t.id === next);
            if (theme) setThemeMode(theme.id);
          }}
          className="mt-2 grid grid-cols-3 gap-1 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-1"
        >
          {THEMES.map(({ id, label, Icon }) => (
            <MenuRadioItem
              key={id}
              value={id}
              // Stays open, so the look can be compared.
              onSelect={(e) => e.preventDefault()}
              onKeyDown={moveSideways}
              className="justify-center gap-1 rounded-lg px-1 py-1.5 text-[11px] text-[var(--color-text-secondary)] data-[state=checked]:bg-[var(--color-accent)] data-[state=checked]:text-[var(--color-accent-ink)]"
            >
              <Icon className="h-3 w-3" aria-hidden="true" />
              {label}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>

        <MenuSeparator />
        <MenuItem asChild>
          <Link href="/my-account">
            <UserRound className="h-3.5 w-3.5" aria-hidden="true" />
            My account
          </Link>
        </MenuItem>
        {!demo && authenticated ? (
          <MenuItem tone="danger" onSelect={() => void onSignOut()}>
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            Logout
          </MenuItem>
        ) : null}
      </MenuContent>
    </Menu>
  );
}
