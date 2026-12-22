"use client";

import React, { useId, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Search } from "lucide-react";
import { cn } from "../lib/utils";
import type { SecondaryItem, SecondaryMenu } from "./nav-config";
import { activeSecondaryId, parseHref, visibleSections, type NavAudience } from "./nav-model";
import { CollapseToggle, useRailCollapsed } from "./collapse-toggle";

function subscribeToHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

function readHash() {
  return window.location.hash;
}

function readNoHash() {
  return "";
}

/**
 * A module's secondary sidebar, built from its `SecondaryMenu` in nav-config.ts.
 *
 * - Every entry is a real link, so it can be opened in a new tab and reached with Tab and Enter.
 * - Exactly one entry is current: `aria-current="page"` for a page or tab, `"location"` for an in-page section.
 * - Destinations come first; quick actions sit in their own section. Page filters never go here.
 * - From `lg` up it is a sticky column that folds to icons (remembered per menu); below that it is a horizontal strip.
 */
export function SecondaryNav({
  menu,
  basePath,
  audience,
  tab,
  hrefFor,
  decorate,
  filterLabel,
  query,
  onQueryChange,
  onNavigate,
}: {
  menu: SecondaryMenu;
  /** The owning module's route; in-page `#anchors` and access checks resolve against it. */
  basePath: string;
  audience: NavAudience;
  /** The page's current `?tab=` value, when the module uses tabs. */
  tab?: string | null;
  /** Replaces an entry's href (for example to carry the member already picked). */
  hrefFor?: (item: SecondaryItem) => string | undefined;
  /** Live descriptions and badges, by item id. */
  decorate?: Readonly<Record<string, { description?: string; badge?: string }>>;
  /** Shows a filter box with this accessible label. */
  filterLabel?: string;
  /** Makes the filter box controlled, for screens that filter their own content too. */
  query?: string;
  onQueryChange?: (query: string) => void;
  onNavigate?: (item: SecondaryItem) => void;
}) {
  const pathname = usePathname() ?? basePath;
  const usesHash = menu.sections.some((section) => section.items.some((item) => item.href.startsWith("#")));
  const hash = useSyncExternalStore(subscribeToHash, usesHash ? readHash : readNoHash, readNoHash);
  const [collapsed, toggleCollapsed] = useRailCollapsed(menu.key);
  const [ownQuery, setOwnQuery] = useState("");
  const filter = query ?? ownQuery;
  const setFilter = onQueryChange ?? setOwnQuery;
  const navId = useId();

  const sections = visibleSections(menu, basePath, audience);
  // Only entries this viewer can see may be current: in demo, Attendance starts at Check-in, not the hidden Occupancy.
  const activeId = activeSecondaryId({ ...menu, sections }, basePath, { pathname, tab, hash });
  const needle = filter.trim().toLowerCase();
  const shownSections = needle
    ? sections
        .map((section) => ({
          ...section,
          items: section.items.filter((item) =>
            [item.label, item.description ?? "", item.keywords ?? "", section.title].some((text) =>
              text.toLowerCase().includes(needle),
            ),
          ),
        }))
        .filter((section) => section.items.length > 0)
    : sections;

  return (
    <div
      className={cn(
        "no-print w-full min-w-0 shrink-0 transition-[width] duration-200 lg:sticky lg:top-20",
        collapsed ? "lg:w-[68px]" : "lg:w-64",
      )}
    >
      <div className="glass-panel space-y-3 rounded-2xl border border-[var(--color-border)] p-3">
        <div className={cn("flex items-center gap-2", collapsed ? "lg:justify-center" : "justify-between")}>
          {filterLabel ? (
            <div className={cn("relative min-w-0 flex-1", collapsed && "lg:hidden")}>
              <Search
                className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--color-text-secondary)]"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label={filterLabel}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder={`${filterLabel}...`}
                className="min-h-9 w-full rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] py-1.5 pr-2.5 pl-8 text-xs text-[var(--color-text-primary)]"
              />
            </div>
          ) : (
            <p className={cn("px-3 text-xs font-semibold text-[var(--color-text-primary)]", collapsed && "lg:hidden")}>
              {menu.label.replace(/ menu$/, "")}
            </p>
          )}
          <CollapseToggle
            collapsed={collapsed}
            onToggle={toggleCollapsed}
            name={menu.label.toLowerCase()}
            controls={navId}
            className="hidden lg:inline-flex"
          />
        </div>

        <nav id={navId} aria-label={menu.label} className="space-y-2.5">
          {shownSections.length === 0 ? (
            <p className="px-3 py-2 text-xs text-[var(--color-text-secondary)]">Nothing matches.</p>
          ) : null}
          {shownSections.map((section, index) => {
            const titleId = `${navId}-${index}`;
            return (
              <div
                key={section.title}
                role="group"
                aria-labelledby={titleId}
                className={cn("space-y-1", index > 0 && "border-t border-[var(--color-border)] pt-2.5")}
              >
                <p
                  id={titleId}
                  className={cn(
                    "px-3 pb-0.5 text-[10px] font-semibold tracking-wider text-[var(--color-text-secondary)] uppercase",
                    collapsed && "lg:sr-only",
                  )}
                >
                  {section.title}
                </p>
                <ul className="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0">
                  {section.items.map((item) => {
                    const href = hrefFor?.(item) ?? item.href;
                    const inPage = item.href.startsWith("#");
                    const samePage = parseHref(href, basePath).path === pathname;
                    const active = item.id === activeId;
                    const extra = decorate?.[item.id];
                    const Icon = item.icon;
                    const className = cn(
                      "flex min-h-11 shrink-0 items-center rounded-xl py-1.5 text-left text-xs font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-accent)] lg:min-h-9 lg:w-full",
                      collapsed ? "gap-2 px-3 lg:justify-center lg:px-0" : "justify-between gap-2 px-3",
                      active
                        ? "bg-[var(--color-accent-soft)] font-semibold text-[var(--color-accent-text)]"
                        : "text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]",
                    );
                    const content = (
                      <>
                        <span className="flex items-center gap-2">
                          <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span className={cn(collapsed && "lg:sr-only")}>{item.label}</span>
                        </span>
                        {extra?.badge ? (
                          <span
                            className={cn(
                              "rounded-md bg-[var(--color-accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--color-accent-text)] tabular-nums",
                              collapsed && "lg:hidden",
                            )}
                          >
                            {extra.badge}
                          </span>
                        ) : null}
                      </>
                    );
                    const common = {
                      className,
                      title: collapsed ? item.label : (extra?.description ?? item.description),
                      onClick: () => onNavigate?.(item),
                    };
                    return (
                      <li key={item.id} className="shrink-0 lg:shrink">
                        {inPage ? (
                          <a href={href} aria-current={active ? "location" : undefined} {...common}>
                            {content}
                          </a>
                        ) : (
                          <Link href={href} aria-current={active ? "page" : undefined} scroll={!samePage} {...common}>
                            {content}
                          </Link>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
