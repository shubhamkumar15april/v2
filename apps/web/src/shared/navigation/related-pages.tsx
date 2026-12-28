"use client";

import React, { useRef } from "react";
import Link from "next/link";
import { cn } from "../lib/utils";
import { useScrollEdges } from "../ui/use-scroll-edges";
import { relatedPages, siblingTabs } from "./nav-model";
import { useNavAudience } from "./secondary-layout";

/** The other pages of `page`'s workflow, without those its tabs already show. */
export function useRelatedLinks(page: string | null) {
  const audience = useNavAudience();
  if (!page) return [];
  const tabs = siblingTabs(page, audience)?.pages ?? [];
  return relatedPages(page, audience).filter((link) => !tabs.some((tab) => tab.href === link.href));
}

/**
 * The "Related" links in a page header: the other pages of the same workflow (`RELATED_SETS` in nav-config.ts) that
 * the viewer can open. Renders nothing when there are none.
 */
export function RelatedPages({
  links,
  id,
  className,
}: {
  links: ReturnType<typeof relatedPages>;
  id?: string;
  className?: string;
}) {
  if (links.length === 0) return null;
  return (
    <nav id={id} aria-label="Related pages" className={cn("flex flex-wrap items-center gap-x-4 text-sm", className)}>
      <span className="text-[var(--color-text-secondary)]">Related</span>
      {links.map((link) => (
        <Link
          key={link.href}
          href={link.href}
          className="inline-flex min-h-11 items-center rounded-lg font-medium text-[var(--color-text-primary)] underline decoration-[var(--color-text-primary)]/35 underline-offset-4 transition-colors hover:decoration-[var(--color-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-text-primary)] sm:min-h-8"
        >
          {link.label}
        </Link>
      ))}
    </nav>
  );
}

/** The second-level menu of a page whose module has none: the pages of its workflow as tabs (`siblingTabs`). */
export function SiblingTabs({ page, className }: { page: string; className?: string }) {
  const audience = useNavAudience();
  const navRef = useRef<HTMLElement>(null);
  useScrollEdges(navRef);
  const tabs = siblingTabs(page, audience);
  if (!tabs) return null;
  return (
    <div className={cn("tab-bar", className)}>
      <nav
        ref={navRef}
        aria-label={`${tabs.label} pages`}
        className="scroll-fade min-w-0 flex-1 scrollbar-none overflow-x-auto"
      >
        <ul className="flex w-max">
          {tabs.pages.map((tab) => (
            <li key={tab.href}>
              <Link href={tab.href} aria-current={tab.href === page ? "page" : undefined} className="tab-link">
                {tab.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
