"use client";

import React from "react";
import Link from "next/link";
import { relatedPages } from "./nav-model";
import { useNavAudience } from "./secondary-layout";

/**
 * The "Related" row under a page title: the other pages of the same workflow (`RELATED_SETS` in nav-config.ts) that
 * the viewer can open. Renders nothing when there are none.
 */
export function RelatedPages({ page }: { page: string }) {
  const audience = useNavAudience();
  const links = relatedPages(page, audience);
  if (links.length === 0) return null;
  return (
    <nav aria-label="Related pages" className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
      <span className="text-[var(--color-text-secondary)]">Related:</span>
      {links.map((link) => (
        <Link
          key={link.href}
          href={link.href}
          className="inline-flex min-h-7 items-center rounded-full border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 font-medium text-[var(--color-text-secondary)] transition-colors hover:border-[var(--color-border-strong)] hover:text-[var(--color-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-accent)]"
        >
          {link.label}
        </Link>
      ))}
    </nav>
  );
}
