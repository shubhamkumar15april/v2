"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft, Ellipsis } from "lucide-react";
import { backLabelFor, menuTitle, ownerOf, pageTrail, type TrailItem } from "../navigation/nav-model";
import { RelatedPages, SiblingTabs, useRelatedLinks } from "../navigation/related-pages";
import { useNavAudience } from "../navigation/secondary-layout";
import { cn } from "../lib/utils";
import { useScrollEdges } from "../ui/use-scroll-edges";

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

/** On phones the actions are one row that scrolls sideways, the main button first; menus they open are dialogs. */
const PHONE_ROW_CLASS =
  "scroll-fade max-sm:relative max-sm:-my-1 max-sm:basis-full max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:py-1 scrollbar-none max-sm:[&_.flex-wrap]:flex-nowrap max-sm:[&>*]:shrink-0 max-sm:[&_.accent-button]:order-first";

function HeaderActions({ children }: { children: React.ReactNode }) {
  const ref = React.useRef<HTMLDivElement>(null);
  useScrollEdges(ref);
  return (
    <div ref={ref} className={`order-4 sm:order-3 ${ACTIONS_CLASS} ${PHONE_ROW_CLASS}`}>
      {children}
    </div>
  );
}

const APP_TITLE = "Forge — Business, in Motion";

/** Names the browser tab after the page. A record's page takes its module's name: no member names in the history. */
function useDocumentTitle(name: string | null) {
  React.useEffect(() => {
    if (!name) return;
    const apply = () => {
      document.title = `${name} | Forge`;
    };
    apply();
    // Next puts its own <title> element in place after the page has loaded; name that one too. Changing the text of
    // the title is not a change of the head's children, so this neither repeats itself nor undoes a print's file name.
    const head = new MutationObserver((changes) => {
      if (changes.some((change) => [...change.addedNodes].some((node) => node.nodeName === "TITLE"))) apply();
    });
    head.observe(document.head, { childList: true });
    return () => {
      head.disconnect();
      document.title = APP_TITLE;
    };
  }, [name]);
}

const BACK_CLASS =
  "inline-flex h-11 w-11 items-center justify-center rounded-full border border-[var(--color-border)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] shadow-xs transition-colors hover:border-[var(--color-border-strong)] hover:bg-[var(--color-bg-subtle)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-text)] sm:h-9 sm:w-9";

/**
 * A page's header in one row: a round arrow to the page above, the title, then related pages and the actions. A page
 * that is a tab is titled after its sidebar entry (`menuTitle`), and the tab names the page. Pages that share a sidebar
 * entry get each other as tabs under it. The way back comes from the navigation model on every page except the home page, so a screen passes `breadcrumbs` or
 * `backHref` only when its parent is not simply its menu entry.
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
  /** The page's own name. On a tab it is the tab's name, and only screen readers get it in the title. */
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
  const relatedPage = relatedTo ?? pathname;
  const related = useRelatedLinks(relatedPage);
  const relatedId = React.useId();
  const [moreOpen, setMoreOpen] = React.useState(false);
  const section = pathname ? menuTitle(pathname, audience) : null;
  useDocumentTitle(embedded || !pathname ? null : section ? title : (ownerOf(pathname)?.label ?? title));

  if (embedded) {
    return actions ? <div className={`no-print mb-4 justify-end ${ACTIONS_CLASS}`}>{actions}</div> : null;
  }

  const parent = pageTrail({ title, pathname: pathname ?? "", backHref, backLabel, breadcrumbs }, audience)
    .slice(0, -1)
    .findLast((item) => item.href);
  const backTo = backHref ?? parent?.href;
  const label = backLabel ?? (backHref ? backLabelFor(backHref) : (parent?.label ?? "Back"));
  const backText = label === "Back" ? "Back" : `Back to ${label}`;
  const backContent = (
    <>
      <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="sr-only">{backText}</span>
    </>
  );

  return (
    // The header sits on the page's gradient, not on a card, so its quiet text takes the stronger on-canvas colour.
    // On phones it is one row and the actions: the related links and the rest of the subtitle open with More.
    <header className="no-print mb-4 flex flex-wrap items-start gap-x-3 gap-y-2 sm:mb-5 sm:gap-y-3 [--color-text-secondary:var(--color-text-on-canvas)]">
      {onBack || backTo ? (
        <nav aria-label="Breadcrumb" className="shrink-0">
          {onBack ? (
            <button type="button" onClick={onBack} title={backText} className={BACK_CLASS}>
              {backContent}
            </button>
          ) : (
            <Link href={backTo!} title={backText} className={BACK_CLASS}>
              {backContent}
            </Link>
          )}
        </nav>
      ) : null}
      <div className="order-1 min-w-0 flex-[1_1_9rem] sm:flex-[1_1_16rem]">
        <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 sm:min-h-9">
          <h1 className="min-w-0 font-display text-xl leading-tight font-semibold tracking-tight wrap-anywhere text-[var(--color-text-primary)] sm:text-2xl">
            {section ?? title}
            {section && section !== title ? <span className="sr-only">: {title}</span> : null}
          </h1>
          {status}
        </div>
        {subtitle ? (
          <p
            className={cn(
              "max-w-3xl text-sm text-[var(--color-text-secondary)] sm:mt-0.5 sm:line-clamp-none",
              related.length > 0 && !moreOpen ? "line-clamp-1" : "",
            )}
          >
            {subtitle}
          </p>
        ) : null}
      </div>
      {related.length > 0 ? (
        <button
          type="button"
          aria-expanded={moreOpen}
          aria-controls={relatedId}
          onClick={() => setMoreOpen((shown) => !shown)}
          className={cn("order-2 shrink-0 sm:hidden", BACK_CLASS)}
        >
          <Ellipsis className="h-4 w-4" aria-hidden="true" />
          <span className="sr-only">More about this page</span>
        </button>
      ) : null}
      <RelatedPages
        id={relatedId}
        links={related}
        className={cn(
          "order-3 basis-full sm:order-2 sm:flex sm:min-h-9 sm:basis-auto sm:pr-2",
          moreOpen ? "" : "max-sm:hidden",
        )}
      />
      {actions ? <HeaderActions>{actions}</HeaderActions> : null}
      {relatedPage ? <SiblingTabs page={relatedPage} className="order-5 basis-full" /> : null}
    </header>
  );
}
