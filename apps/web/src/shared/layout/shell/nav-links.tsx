"use client";

import React from "react";
import Link from "next/link";
import { useCustomization } from "../../customization/preferences";
import { cn } from "../../lib/utils";
import { useNavAudience } from "../../navigation/secondary-layout";
import {
  isEntryHidden,
  isEntryPinned,
  ownerOf,
  visiblePrimaryGroups,
  type SidebarEntry,
} from "../../navigation/nav-model";

function NavItemLink({
  item,
  active,
  collapsed,
  onNavigate,
}: {
  item: SidebarEntry;
  active: boolean;
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      aria-label={collapsed ? item.label : undefined}
      title={collapsed ? item.label : undefined}
      className={cn(
        "relative flex min-h-11 items-center rounded-xl py-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-accent-text)] lg:min-h-8.5",
        collapsed ? "justify-center px-0" : "gap-2.5 px-2.5",
        active
          ? "bg-[var(--color-accent-soft)] font-semibold text-[var(--color-accent-text)]"
          : "text-[var(--color-text-primary)]/85 hover:bg-[var(--color-bg-subtle)]/60 hover:text-[var(--color-text-primary)]",
      )}
    >
      <Icon
        className={cn(
          "h-4 w-4 shrink-0",
          active ? "text-[var(--color-accent-text)]" : "text-[var(--color-text-secondary)]",
        )}
      />
      {!collapsed ? <span className="truncate">{item.label}</span> : null}
    </Link>
  );
}

/** The primary sidebar, built from nav-config.ts. The entry whose page owns the current route is the one active entry. */
export function NavLinks({
  pathname,
  collapsed = false,
  onNavigate,
  id,
}: {
  pathname: string;
  collapsed?: boolean;
  onNavigate?: () => void;
  id?: string;
}) {
  const { hiddenHrefs, pinnedHrefs } = useCustomization().prefs.nav;
  const activeId = ownerOf(pathname)?.id ?? null;
  const isActive = (entry: SidebarEntry) => entry.pages.some((page) => page.id === activeId);

  const groups = visiblePrimaryGroups(useNavAudience());
  const isPinned = (entry: SidebarEntry) => isEntryPinned(entry, pinnedHrefs) && !isEntryHidden(entry, hiddenHrefs);
  // Pins keep the order they were made in.
  const pinOrder = (entry: SidebarEntry) =>
    pinnedHrefs.findIndex((href) => entry.pages.some((page) => page.href === href));
  const pinned = groups
    .flatMap((group) => group.entries)
    .filter(isPinned)
    .sort((a, b) => pinOrder(a) - pinOrder(b));

  const sections = [
    { label: "Pinned", entries: pinned },
    ...groups.map((group) => ({
      label: group.label,
      entries: group.entries.filter(
        (entry) => !isPinned(entry) && (!isEntryHidden(entry, hiddenHrefs) || isActive(entry)),
      ),
    })),
  ].filter((section) => section.entries.length > 0);

  return (
    <nav id={id} aria-label="Primary navigation" className="space-y-4">
      {sections.map((section, index) => (
        <div key={section.label ?? "menu"}>
          {collapsed ? (
            index > 0 ? (
              <div className="mx-2 my-1.5 border-t border-[var(--color-border)]/70" aria-hidden="true" />
            ) : null
          ) : section.label ? (
            <p
              className={cn(
                "mb-0.5 px-2.5 py-1 text-xs font-medium",
                section.label === "Pinned" ? "text-[var(--color-accent-text)]" : "text-[var(--color-text-secondary)]",
              )}
            >
              {section.label}
            </p>
          ) : null}
          <ul aria-label={section.label ?? undefined} className="space-y-0.5">
            {section.entries.map((entry) => (
              <li key={entry.id}>
                <NavItemLink item={entry} active={isActive(entry)} collapsed={collapsed} onNavigate={onNavigate} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}
