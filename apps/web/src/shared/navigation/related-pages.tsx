"use client";

import React from "react";
import Link from "next/link";
import { cn } from "../lib/utils";
import { relatedPages } from "./nav-model";
import { useNavAudience } from "./secondary-layout";

/**
 * The "Related" links in a page header: the other pages of the same workflow (`RELATED_SETS` in nav-config.ts) that
 * the viewer can open. Renders nothing when there are none.
 */
export function RelatedPages({ page, className }: { page: string; className?: string }) {
  const audience = useNavAudience();
  const links = relatedPages(page, audience);
  if (links.length === 0) return null;
  return (
    <nav aria-label="Related pages" className={cn("flex flex-wrap items-center gap-x-4 text-sm", className)}>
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
