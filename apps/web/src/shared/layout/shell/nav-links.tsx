"use client";

import React from "react";
import Link from "next/link";
import { Minus, Plus } from "lucide-react";
import { useCustomization } from "../../customization/preferences";
import { cn } from "../../lib/utils";
import { FIXED_NAV_GROUPS, type PrimaryItem } from "../../navigation/nav-config";
import { ownerOf, visiblePrimaryGroups } from "../../navigation/nav-model";

function NavItemLink({
  item,
  active,
  collapsed,
  onNavigate,
}: {
  item: PrimaryItem;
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
        "relative flex min-h-11 items-center rounded-lg py-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-accent-text)] lg:min-h-8.5",
        collapsed ? "justify-center px-0" : "gap-2.5 px-2.5",
        active
          ? "bg-[var(--color-bg-hover)]/70 text-[var(--color-text-primary)] before:absolute before:inset-y-1 before:left-0 before:w-[3px] before:rounded-full before:bg-[var(--color-accent-text)]"
          : "text-[var(--color-text-primary)]/85 hover:bg-[var(--color-bg-subtle)]/60 hover:text-[var(--color-text-primary)]",
      )}
    >
      <Icon
        className={cn(
          "h-4 w-4 shrink-0",
          active ? "text-[var(--color-text-primary)]" : "text-[var(--color-text-secondary)]",
        )}
      />
      {!collapsed ? <span className="truncate">{item.label}</span> : null}
    </Link>
  );
}

/** The primary sidebar, built from nav-config.ts. The item that owns the current route is the one active entry. */
export function NavLinks({
  pathname,
  role,
  demo,
  collapsed = false,
  onNavigate,
  id,
}: {
  pathname: string;
  role: string | null;
  demo: boolean;
  collapsed?: boolean;
  onNavigate?: () => void;
  id?: string;
}) {
  const { prefs, updatePrefs } = useCustomization();
  const collapsedGroups = prefs.nav.collapsedGroups;
  const activeId = ownerOf(pathname)?.id ?? null;
  const groupIdBase = React.useId();

  const toggleGroup = (groupName: string) => {
    updatePrefs((prev) => ({
      ...prev,
      nav: {
        ...prev.nav,
        collapsedGroups: {
          ...prev.nav.collapsedGroups,
          [groupName]: !prev.nav.collapsedGroups[groupName],
        },
      },
    }));
  };

  const groups = visiblePrimaryGroups({ role, demo });
  const allAllowedItems = groups.flatMap((g) => g.items);
  const pinnedItems = prefs.nav.pinnedHrefs
    .map((href) => allAllowedItems.find((i) => i.href === href))
    .filter((i): i is PrimaryItem => Boolean(i))
    .filter((i) => !prefs.nav.hiddenHrefs.includes(i.href));
  const pinnedHrefSet = new Set(pinnedItems.map((i) => i.href));

  return (
    <nav id={id} aria-label="Primary navigation" className="space-y-3">
      {pinnedItems.length > 0 ? (
        <div>
          {!collapsed ? (
            <p className="mb-0.5 px-2.5 py-1 text-[11px] font-medium tracking-wide text-[var(--color-accent-text)] uppercase">
              Pinned
            </p>
          ) : null}
          <ul className="space-y-0.5">
            {pinnedItems.map((item) => (
              <li key={`pin-${item.href}`}>
                <NavItemLink item={item} active={item.id === activeId} collapsed={collapsed} onNavigate={onNavigate} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {groups.map((section, sectionIdx) => {
        const visibleItems = section.items.filter(
          (i) => !pinnedHrefSet.has(i.href) && (!prefs.nav.hiddenHrefs.includes(i.href) || i.id === activeId),
        );

        if (visibleItems.length === 0) return null;

        const collapsible = section.label !== null && !FIXED_NAV_GROUPS.has(section.group);
        const hasActiveChild = visibleItems.some((item) => item.id === activeId);
        const isCollapsed = !collapsed && Boolean(collapsible && collapsedGroups[section.group] && !hasActiveChild);
        const listId = `${groupIdBase}-${sectionIdx}`;

        return (
          <div key={section.group}>
            {collapsed ? (
              sectionIdx > 0 || pinnedItems.length > 0 ? (
                <div className="mx-2 my-1.5 border-t border-[var(--color-border)]/70" aria-hidden="true" />
              ) : null
            ) : collapsible ? (
              <button
                type="button"
                onClick={() => toggleGroup(section.group)}
                aria-expanded={!isCollapsed}
                aria-controls={listId}
                className="mb-0.5 flex min-h-6 w-full items-center justify-between rounded-md px-2.5 py-1 text-[11px] font-medium tracking-wide text-[var(--color-text-secondary)] uppercase hover:text-[var(--color-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-accent)]"
              >
                <span>{section.label}</span>
                {isCollapsed ? (
                  <Plus className="h-3 w-3 opacity-70" aria-hidden="true" />
                ) : (
                  <Minus className="h-3 w-3 opacity-70" aria-hidden="true" />
                )}
              </button>
            ) : section.label !== null ? (
              <p className="mb-0.5 px-2.5 py-1 text-[11px] font-medium tracking-wide text-[var(--color-text-secondary)] uppercase">
                {section.label}
              </p>
            ) : null}

            {!isCollapsed ? (
              <ul id={listId} className="space-y-0.5">
                {visibleItems.map((item) => (
                  <li key={item.href}>
                    <NavItemLink
                      item={item}
                      active={item.id === activeId}
                      collapsed={collapsed}
                      onNavigate={onNavigate}
                    />
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        );
      })}
    </nav>
  );
}
