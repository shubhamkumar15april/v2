"use client";

import React from "react";
import Link from "next/link";
import { useCustomization } from "../../customization/preferences";
import { cn } from "../../lib/utils";
import { CollapseToggle } from "../../navigation/collapse-toggle";
import { NavLinks } from "./nav-links";

/** The floating desktop sidebar (lg and up): brand, collapse toggle, primary navigation and sync status. */
export function DesktopSidebar({
  homeHref,
  tagline,
  pathname,
  role,
  demo,
  online,
}: {
  homeHref: string;
  tagline: string;
  pathname: string;
  role: string | null;
  demo: boolean;
  online: boolean;
}) {
  const { prefs, updatePrefs } = useCustomization();
  const toggleSidebar = () =>
    updatePrefs((prev) => ({ ...prev, nav: { ...prev.nav, sidebarCollapsed: !prev.nav.sidebarCollapsed } }));

  return (
    <aside
      className={cn(
        "glass-navigation hidden shrink-0 flex-col rounded-2xl border border-[var(--color-border)] pt-5 pb-1 transition-[width] duration-200 lg:sticky lg:top-4 lg:my-4 lg:flex lg:h-[calc(100vh-2rem)]",
        prefs.nav.sidebarCollapsed ? "w-[68px] px-2" : "w-[220px] px-3",
      )}
    >
      {prefs.nav.sidebarCollapsed ? (
        <div className="flex flex-col items-center gap-2.5 pb-3">
          <Link
            href={homeHref}
            title="Forge"
            className="font-display inline-flex items-baseline text-xl font-extrabold tracking-tight text-[var(--color-text-primary)]"
          >
            f<span className="text-[var(--color-accent-text)]">.</span>
          </Link>
          <CollapseToggle collapsed onToggle={toggleSidebar} name="sidebar" controls="forge-primary-nav" />
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2 px-2 pb-3">
          <div className="min-w-0">
            <Link
              href={homeHref}
              className="font-display inline-flex items-baseline gap-1 text-2xl font-bold tracking-tight text-[var(--color-text-primary)]"
            >
              <span>
                forge<span className="text-[var(--color-accent-text)]">.</span>
              </span>
            </Link>
            {tagline ? (
              <p className="mt-0.5 truncate text-[11px] font-medium tracking-wide text-[var(--color-text-secondary)] uppercase">
                {tagline}
              </p>
            ) : null}
          </div>
          <CollapseToggle collapsed={false} onToggle={toggleSidebar} name="sidebar" controls="forge-primary-nav" />
        </div>
      )}

      <div className={cn("mt-2 min-h-0 flex-1 overflow-y-auto", prefs.nav.sidebarCollapsed ? "" : "pr-1")}>
        <NavLinks
          id="forge-primary-nav"
          pathname={pathname}
          role={role}
          demo={demo}
          collapsed={Boolean(prefs.nav.sidebarCollapsed)}
        />
      </div>

      <div
        className={cn(
          "mt-3 border-t border-[var(--color-border)] pt-3 pb-4",
          prefs.nav.sidebarCollapsed ? "flex justify-center px-1" : "px-2.5",
        )}
      >
        {prefs.nav.sidebarCollapsed ? (
          <span
            title={`${online ? "Live sync" : "Offline"} · ${demo ? "DEMO" : "SERVER"}`}
            className={cn("h-2 w-2 rounded-full", online ? "bg-[var(--color-success)]" : "bg-[var(--color-danger)]")}
          />
        ) : (
          <div className="text-xs text-[var(--color-text-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <span
                className={cn(
                  "h-1.5 w-1.5 rounded-full",
                  online ? "bg-[var(--color-success)]" : "bg-[var(--color-danger)]",
                )}
                aria-hidden="true"
              />
              <span>
                {online ? "Live sync" : "Offline"} · {demo ? "DEMO" : "SERVER"}
              </span>
            </span>
          </div>
        )}
      </div>
    </aside>
  );
}
