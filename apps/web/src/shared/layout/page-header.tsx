"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Breadcrumbs, type BreadcrumbItem } from "../ui/breadcrumbs";
import { backLabelFor } from "../navigation/nav-model";
import { RelatedPages } from "../navigation/related-pages";

const EmbeddedScreenContext = React.createContext(false);

/**
 * Renders a full screen inside another workspace (for example a Members tab). The host shows the title, so the
 * screen's own PageHeader keeps only its actions.
 */
export function EmbeddedScreen({ children }: { children: React.ReactNode }) {
  return <EmbeddedScreenContext.Provider value={true}>{children}</EmbeddedScreenContext.Provider>;
}

export function PageHeader({
  title,
  subtitle,
  backHref,
  backLabel,
  onBack,
  actions,
  breadcrumbs,
  status,
  relatedTo,
}: {
  title: string;
  subtitle?: string;
  /** Where Back goes. Prefer the owning module's page (see docs/architecture/navigation.md). */
  backHref?: string;
  /** Defaults to the name nav-config.ts gives `backHref` ("Members", "Payments & invoices", …). */
  backLabel?: string;
  /** Replaces the link with a button, for in-page steps that must run code before leaving. */
  onBack?: () => void;
  actions?: React.ReactNode;
  /** Where the page sits, ending with the current page. Shown instead of the plain "/ Back label" link. */
  breadcrumbs?: readonly BreadcrumbItem[];
  /** A status badge shown beside the title. */
  status?: React.ReactNode;
  /**
   * Which page this is for the "Related" links (nav-config.ts `RELATED_SETS`). Defaults to the current route; a
   * Members tab passes `/members?tab=…`.
   */
  relatedTo?: string;
}) {
  const embedded = React.useContext(EmbeddedScreenContext);
  const pathname = usePathname();
  const relatedPage = relatedTo ?? pathname;
  const showBackBar = Boolean(onBack || backHref);
  const crumbs = breadcrumbs && breadcrumbs.length > 0 ? breadcrumbs : null;
  const label = backLabel ?? (backHref ? backLabelFor(backHref) : "Back");
  // With breadcrumbs the trail names the parent, so the control just says Back; otherwise it names where it goes.
  const backText = crumbs ? "Back" : label;
  const backClass =
    "inline-flex min-h-8 items-center gap-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 text-xs font-medium text-[var(--color-text-secondary)] transition-colors hover:border-[var(--color-border-strong)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-accent)]";

  if (embedded) {
    return actions ? <div className="no-print mb-4 flex flex-wrap justify-end gap-2">{actions}</div> : null;
  }

  return (
    <header className="no-print mb-4 flex flex-wrap items-start justify-between gap-3 sm:items-end">
      <div className="min-w-0 flex-1">
        {showBackBar || crumbs ? (
          <div className="mb-1.5 flex flex-wrap items-center gap-2 text-xs text-[var(--color-text-secondary)]">
            {showBackBar ? (
              onBack ? (
                <button
                  type="button"
                  onClick={onBack}
                  aria-label={label === "Back" ? undefined : `Back to ${label}`}
                  className={backClass}
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{backText}</span>
                </button>
              ) : (
                <Link
                  href={backHref!}
                  aria-label={label === "Back" ? undefined : `Back to ${label}`}
                  className={backClass}
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{backText}</span>
                </Link>
              )
            ) : null}
            {crumbs ? <Breadcrumbs items={crumbs} /> : null}
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="font-display text-xl font-bold tracking-tight text-[var(--color-text-primary)] sm:text-[22px]">
            {title}
          </h1>
          {status}
        </div>
        {subtitle ? <p className="mt-0.5 text-xs text-[var(--color-text-secondary)] sm:text-sm">{subtitle}</p> : null}
        {relatedPage ? <RelatedPages page={relatedPage} /> : null}
      </div>
      {actions ? <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}
