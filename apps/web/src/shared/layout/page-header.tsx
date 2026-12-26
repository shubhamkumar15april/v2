"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { backLabelFor, pageTrail, type TrailItem } from "../navigation/nav-model";
import { RelatedPages } from "../navigation/related-pages";
import { useNavAudience } from "../navigation/secondary-layout";

const EmbeddedScreenContext = React.createContext(false);

/**
 * Renders a full screen inside another workspace (for example a Members tab). The host shows the title, so the
 * screen's own PageHeader keeps only its actions.
 */
export function EmbeddedScreen({ children }: { children: React.ReactNode }) {
  return <EmbeddedScreenContext.Provider value={true}>{children}</EmbeddedScreenContext.Provider>;
}

/** Screens pass buttons, links and selects of different sizes; in a header they share one height, corner and text size. */
const ACTIONS_CLASS =
  "flex max-w-full flex-wrap items-center gap-2 [&_:is(a,button,select)]:min-h-11 [&_:is(a,button,select)]:rounded-lg [&_:is(a,button,select)]:text-sm sm:[&_:is(a,button,select)]:min-h-10";

const BACK_CLASS =
  "inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-bg-surface)]/60 hover:text-[var(--color-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-[var(--color-text-primary)] sm:min-h-8";

/**
 * A page's header: one row of places to go (the page above on the left, related pages on the right), then the title
 * with its actions. The way back comes from the navigation model on every page except the home page, so a screen passes
 * `breadcrumbs` or `backHref` only when its parent is not simply its menu entry.
 */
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
  /** Where Back goes, when that is not the page above it in the menus (docs/architecture/navigation.md). */
  backHref?: string;
  /** Defaults to the name nav-config.ts gives `backHref` ("Members", "Payments & invoices", …). */
  backLabel?: string;
  /** Replaces the link with a button, for in-page steps that must run code before leaving. */
  onBack?: () => void;
  actions?: React.ReactNode;
  /** Where the page sits, ending with the current page. Back goes to the last one before it that has an `href`. */
  breadcrumbs?: readonly TrailItem[];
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
  const audience = useNavAudience();

  if (embedded) {
    return actions ? <div className={`no-print mb-4 justify-end ${ACTIONS_CLASS}`}>{actions}</div> : null;
  }

  const parent = pageTrail({ title, pathname: pathname ?? "", backHref, backLabel, breadcrumbs }, audience)
    .slice(0, -1)
    .findLast((item) => item.href);
  const backTo = backHref ?? parent?.href;
  const label = backLabel ?? (backHref ? backLabelFor(backHref) : (parent?.label ?? "Back"));
  const relatedPage = relatedTo ?? pathname;
  const backContent = (
    <>
      <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="truncate">{label === "Back" ? "Back" : `Back to ${label}`}</span>
    </>
  );

  return (
    // The header sits on the page's gradient, not on a card, so its quiet text takes the stronger on-canvas colour.
    // On phones the related links move below the title; the empty line keeps the title off the first row elsewhere.
    <header className="no-print -mt-2 mb-5 flex flex-wrap items-start gap-x-6 [--color-text-secondary:var(--color-text-on-canvas)] sm:-mt-1">
      {onBack || backTo ? (
        <nav aria-label="Breadcrumb" className="-ml-2 min-w-0">
          {onBack ? (
            <button type="button" onClick={onBack} className={BACK_CLASS}>
              {backContent}
            </button>
          ) : (
            <Link href={backTo!} className={BACK_CLASS}>
              {backContent}
            </Link>
          )}
        </nav>
      ) : null}
      {relatedPage ? (
        <RelatedPages page={relatedPage} className="order-3 w-full sm:order-none sm:ml-auto sm:w-auto" />
      ) : null}
      <div aria-hidden="true" className="order-1 h-0 w-full sm:h-1" />
      <div className="order-2 min-w-0 flex-[1_1_16rem]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="min-w-0 font-display text-xl leading-tight font-bold tracking-tight wrap-anywhere text-[var(--color-text-primary)] sm:text-2xl">
            {title}
          </h1>
          {status}
        </div>
        {subtitle ? <p className="mt-1 max-w-3xl text-sm text-[var(--color-text-secondary)]">{subtitle}</p> : null}
      </div>
      {actions ? <div className={`order-4 mt-3 sm:mt-0 ${ACTIONS_CLASS}`}>{actions}</div> : null}
    </header>
  );
}
