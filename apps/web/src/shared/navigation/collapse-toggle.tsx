"use client";

import React, { useCallback, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useCustomization, useOptionalCustomization } from "../customization/preferences";
import { cn } from "../lib/utils";

/**
 * The one collapse button for sidebars ("Collapse sidebar", "Collapse members menu"): it names the menu, says
 * whether it is open (`aria-expanded`) and which element it folds (`aria-controls`).
 */
export function CollapseToggle({
  collapsed,
  onToggle,
  name,
  controls,
  className,
}: {
  collapsed: boolean;
  onToggle: () => void;
  /** Lower-case name used in the label, e.g. "sidebar" or "members menu". */
  name: string;
  controls?: string;
  className?: string;
}) {
  const label = `${collapsed ? "Expand" : "Collapse"} ${name}`;
  return (
    <button
      type="button"
      aria-label={label}
      aria-expanded={!collapsed}
      aria-controls={controls}
      title={label}
      onClick={onToggle}
      className={cn(
        "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] transition-colors hover:border-[var(--color-border-strong)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)]",
        className,
      )}
    >
      {collapsed ? (
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
      ) : (
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
      )}
    </button>
  );
}

/**
 * A secondary sidebar's folded state, remembered in workspace preferences (`nav.collapsedRails[key]`). Without a
 * CustomizationProvider (a screen rendered on its own) it is kept for the page's lifetime only.
 */
export function useRailCollapsed(key: string): [boolean, () => void] {
  const customization = useOptionalCustomization();
  const [localCollapsed, setLocalCollapsed] = useState(false);
  const updatePrefs = customization?.updatePrefs;
  const collapsed = customization ? Boolean(customization.prefs.nav.collapsedRails?.[key]) : localCollapsed;
  const toggle = useCallback(() => {
    if (!updatePrefs) {
      setLocalCollapsed((prev) => !prev);
      return;
    }
    updatePrefs((prev) => ({
      ...prev,
      nav: {
        ...prev.nav,
        collapsedRails: { ...prev.nav.collapsedRails, [key]: !prev.nav.collapsedRails?.[key] },
      },
    }));
  }, [key, updatePrefs]);
  return [collapsed, toggle];
}

/** The primary sidebar's folded state (`nav.sidebarCollapsed`). */
export function useSidebarCollapsed(): [boolean, () => void] {
  const { prefs, updatePrefs } = useCustomization();
  const collapsed = Boolean(prefs.nav.sidebarCollapsed);
  const toggle = useCallback(() => {
    updatePrefs((prev) => ({ ...prev, nav: { ...prev.nav, sidebarCollapsed: !prev.nav.sidebarCollapsed } }));
  }, [updatePrefs]);
  return [collapsed, toggle];
}
