"use client";

import React, { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, Search } from "lucide-react";
import { cn } from "../lib/utils";
import { headerAction, type SecondaryItem, type SecondaryMenu } from "./nav-config";
import { activeSecondaryId, parseHref, visibleSections, type NavAudience } from "./nav-model";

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

export interface SecondaryDecoration {
  description?: string;
  badge?: string;
  /** "danger" for a count of problems; the default is a quiet count. */
  badgeTone?: "neutral" | "danger";
}

/** The "Actions" button at the end of the bar: the module's quick actions, as links in a small panel. */
function ActionsMenu({ items, name }: { items: readonly SecondaryItem[]; name: string }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div
      ref={rootRef}
      className="relative shrink-0"
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label={`Actions: ${name}`}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3 text-sm font-medium text-[var(--color-text-primary)] transition-colors hover:border-[var(--color-border-strong)] hover:bg-[var(--color-bg-subtle)] lg:min-h-9"
      >
        Actions
        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
      {open ? (
        <ul
          id={panelId}
          aria-label="Quick actions"
          className="glass-popover absolute top-full right-0 z-30 mt-2 w-64 rounded-xl border p-1.5"
        >
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <li key={item.id}>
                <Link
                  href={item.href}
                  onClick={() => setOpen(false)}
                  className="flex min-h-11 items-center gap-2.5 rounded-lg px-2.5 py-1.5 hover:bg-[var(--color-bg-subtle)]"
                >
                  <Icon className="h-4 w-4 shrink-0 text-[var(--color-text-secondary)]" aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-[var(--color-text-primary)]">{item.label}</span>
                    {item.description ? (
                      <span aria-hidden="true" className="block text-xs text-[var(--color-text-secondary)]">
                        {item.description}
                      </span>
                    ) : null}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * A module's sub-navigation: one horizontal bar under the page title, built from its `SecondaryMenu` in nav-config.ts.
 *
 * - Every entry is a real link, so it can be opened in a new tab and reached with Tab and Enter.
 * - Exactly one entry is current: `aria-current="page"` for a page or tab, `"location"` for an in-page section.
 * - Destinations sit in the bar, with a divider between sections. The main actions are buttons at its end
 *   (`barButton`); the other quick actions sit in its "Actions" menu, without the ones that already have a button
 *   elsewhere (`ownButton`). Page filters never go here.
 * - The entries scroll sideways when they don't fit, with the current one brought into view.
 */
export function SecondaryNav({
  menu,
  basePath,
  audience,
  tab,
  hrefFor,
  decorate,
  filterLabel,
  query = "",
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
  decorate?: Readonly<Record<string, SecondaryDecoration>>;
  /** Shows a search box with this accessible label, for a screen that filters its own content (Settings). */
  filterLabel?: string;
  query?: string;
  onQueryChange?: (query: string) => void;
  onNavigate?: (item: SecondaryItem) => void;
}) {
  const pathname = usePathname() ?? basePath;
  const usesHash = menu.sections.some((section) => section.items.some((item) => item.href.startsWith("#")));
  const hash = useSyncExternalStore(subscribeToHash, usesHash ? readHash : readNoHash, readNoHash);
  const navRef = useRef<HTMLElement>(null);

  const sections = visibleSections(menu, basePath, audience);
  // Only entries this viewer can see may be current: in demo, Attendance starts at Check-in, not the hidden Occupancy.
  const activeId = activeSecondaryId({ ...menu, sections }, basePath, { pathname, tab, hash });
  const destinations = sections.filter((section) => section.kind === "destinations");
  const allActions = sections.filter((section) => section.kind === "actions").flatMap((section) => section.items);
  const actions = allActions.filter((item) => !item.ownButton && !item.barButton);
  const inHeader = headerAction(audience.demo).href;
  const buttons = allActions.filter((item) => item.barButton && item.href !== inHeader);

  useEffect(() => {
    const nav = navRef.current;
    const current = nav?.querySelector<HTMLElement>("[aria-current]");
    if (!nav || !current || nav.scrollWidth <= nav.clientWidth) return;
    nav.scrollLeft = current.offsetLeft - (nav.clientWidth - current.offsetWidth) / 2;
  }, [activeId]);

  return (
    <div className="glass-panel no-print relative z-10 flex w-full min-w-0 flex-wrap items-center gap-2 rounded-2xl border border-[var(--color-border)] p-2">
      <nav
        ref={navRef}
        aria-label={menu.label}
        className={cn(
          "relative min-w-0 flex-1 scrollbar-none overflow-x-auto",
          // The buttons go to a second row before the links have to scroll.
          buttons.length > 0 && "basis-[min(100%,32rem)]",
        )}
      >
        <div className="flex items-center">
          {destinations.map((section, index) => (
            <ul
              key={section.title}
              aria-label={section.title}
              className={cn(
                "flex shrink-0 items-center gap-1",
                index > 0 && "ml-1.5 border-l border-[var(--color-border)] pl-1.5",
              )}
            >
              {section.items.map((item) => {
                // An `#anchor` only works on the module's own page; from its other pages it leads back there.
                const inPage = item.href.startsWith("#") && pathname === basePath;
                const ownHref = item.href.startsWith("#") && !inPage ? `${basePath}${item.href}` : item.href;
                const href = hrefFor?.(item) ?? ownHref;
                const samePage = parseHref(href, basePath).path === pathname;
                const active = item.id === activeId;
                const extra = decorate?.[item.id];
                const content = (
                  <>
                    <span>{item.label}</span>
                    {extra?.badge ? (
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums",
                          extra.badgeTone === "danger"
                            ? "bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]"
                            : "bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]",
                        )}
                      >
                        {extra.badge}
                      </span>
                    ) : null}
                  </>
                );
                const common = {
                  className: cn(
                    "flex min-h-11 items-center gap-2 rounded-xl px-3.5 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--color-accent-text)] lg:min-h-9",
                    active
                      ? "bg-[var(--color-accent-soft)] font-semibold text-[var(--color-accent-text)]"
                      : "text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]",
                  ),
                  title: extra?.description ?? item.description,
                  onClick: () => onNavigate?.(item),
                };
                return (
                  <li key={item.id} className="shrink-0">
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
          ))}
        </div>
      </nav>
      {filterLabel ? (
        <div className="relative w-full sm:w-36">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--color-text-secondary)]"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label={filterLabel}
            value={query}
            onChange={(e) => onQueryChange?.(e.target.value)}
            placeholder={filterLabel}
            className="field w-full pr-2.5 pl-8 lg:min-h-9"
          />
        </div>
      ) : null}
      {buttons.length > 0 ? (
        <div className="flex min-w-0 grow items-center gap-2 sm:grow-0">
          {[...buttons]
            // The main one sits at the right.
            .sort((a, b) => Number(a.barButton === "primary") - Number(b.barButton === "primary"))
            .map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.id}
                  href={item.href}
                  title={item.description}
                  className={cn(
                    "inline-flex min-h-11 grow items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-semibold whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-accent-text)] lg:min-h-9",
                    item.barButton === "primary"
                      ? "bg-[var(--color-accent)] text-[var(--color-accent-ink)] hover:bg-[var(--color-accent-hover)]"
                      : "border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]",
                  )}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
        </div>
      ) : null}
      {actions.length > 0 ? <ActionsMenu items={actions} name={menu.label.replace(/ menu$/, "")} /> : null}
    </div>
  );
}
