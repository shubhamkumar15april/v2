/**
 * Pure functions over `nav-config.ts`: who sees what, and which entry is active. Kept free of React so the
 * regression tests (tests/unit/shared/navigation) can check every route and role directly.
 */
import { startsInPortal, type Can } from "../auth/access";
import { canAccessRoute } from "../auth/route-access";
import { isDemoMode } from "../config/mode";
import {
  FLAT_NAV_ORDER,
  LOCKED_NAV_HREFS,
  MOBILE_SHORTCUTS,
  RELATED_SETS,
  RELATED_VIEWS,
  PRIMARY_NAV,
  SETTINGS_NAV,
  SIDEBAR,
  type PrimaryItem,
  type SecondaryItem,
  type SecondaryMenu,
  type SecondarySection,
  type SidebarArea,
} from "./nav-config";

export interface NavAudience {
  can: Can;
}

interface ParsedHref {
  path: string;
  tab: string | null;
  hash: string | null;
}

/** Splits `/members?tab=add` or `#check-in` (relative to `basePath`) into its parts. */
export function parseHref(href: string, basePath = ""): ParsedHref {
  const hashAt = href.indexOf("#");
  const hash = hashAt >= 0 ? href.slice(hashAt + 1) : null;
  const beforeHash = hashAt >= 0 ? href.slice(0, hashAt) : href;
  const queryAt = beforeHash.indexOf("?");
  const path = (queryAt >= 0 ? beforeHash.slice(0, queryAt) : beforeHash) || basePath;
  const tab = queryAt >= 0 ? new URLSearchParams(beforeHash.slice(queryAt + 1)).get("tab") : null;
  return { path, tab, hash };
}

function matchesPrefix(pathname: string, prefix: string) {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/** Every item that owns routes: the sidebar items plus Settings. */
export const ROUTE_OWNERS: readonly PrimaryItem[] = [...PRIMARY_NAV, SETTINGS_NAV];

/** The one item that owns `pathname` (longest `owns` prefix), or null for public and system pages. */
export function ownerOf(pathname: string): PrimaryItem | null {
  let best: { item: PrimaryItem; length: number } | null = null;
  for (const item of ROUTE_OWNERS) {
    for (const prefix of item.owns ?? [item.href]) {
      if (matchesPrefix(pathname, prefix) && (!best || prefix.length > best.length)) {
        best = { item, length: prefix.length };
      }
    }
  }
  return best?.item ?? null;
}

function canSeePath(path: string, audience: NavAudience) {
  return canAccessRoute(path, audience.can);
}

export function isPrimaryVisible(item: PrimaryItem, audience: NavAudience): boolean {
  if (isDemoMode() && item.serverOnly) return false;
  return canSeePath(item.href, audience);
}

export function isSecondaryVisible(item: SecondaryItem, basePath: string, audience: NavAudience): boolean {
  if (isDemoMode() && item.serverOnly) return false;
  if (item.needs && !audience.can(item.needs)) return false;
  return canSeePath(parseHref(item.href, basePath).path, audience);
}

/** One line of the sidebar: a page, or an area with several (`SidebarArea`). */
export interface SidebarEntry {
  id: string;
  label: string;
  /** The first page the viewer may open. */
  href: string;
  icon: PrimaryItem["icon"];
  /** The pages behind it that the viewer may open; never empty. */
  pages: readonly PrimaryItem[];
}

export interface VisibleGroup {
  /** The heading; null for a flat list, which has none. */
  label: string | null;
  entries: SidebarEntry[];
}

const pageEntry = (page: PrimaryItem): SidebarEntry => ({
  id: page.id,
  label: page.label,
  href: page.href,
  icon: page.icon,
  pages: [page],
});

function visiblePages(ids: readonly string[], audience: NavAudience): PrimaryItem[] {
  return ids.flatMap((id) => PRIMARY_NAV.find((item) => item.id === id && isPrimaryVisible(item, audience)) ?? []);
}

function visibleEntry(entry: string | SidebarArea, audience: NavAudience): SidebarEntry | null {
  const pages = visiblePages(typeof entry === "string" ? [entry] : entry.pages, audience);
  const first = pages[0];
  if (!first) return null;
  if (typeof entry === "string" || pages.length === 1) return pageEntry(first);
  return { id: entry.id, label: entry.label, icon: entry.icon, href: first.href, pages };
}

/** True when the audience gets one short list without group headings (members). */
export function isFlatNav(audience: NavAudience): boolean {
  return startsInPortal(audience.can) && !audience.can("members.read");
}

/** The primary sidebar for an audience, in config order. Empty groups are dropped. */
export function visiblePrimaryGroups(audience: NavAudience): VisibleGroup[] {
  if (isFlatNav(audience)) {
    const entries = visiblePages(FLAT_NAV_ORDER, audience).map(pageEntry);
    return entries.length > 0 ? [{ label: null, entries }] : [];
  }
  return SIDEBAR.map((group) => ({
    label: group.label,
    entries: group.entries.flatMap((entry) => visibleEntry(entry, audience) ?? []),
  })).filter((group) => group.entries.length > 0);
}

/** The area a page belongs to, or null for a page that is a sidebar entry of its own. */
function areaOf(id: string): SidebarArea | null {
  for (const group of SIDEBAR) {
    for (const entry of group.entries) {
      if (typeof entry !== "string" && entry.pages.includes(id)) return entry;
    }
  }
  return null;
}

/** The heading the command palette files a page under: its area, or else its sidebar group. */
function categoryOf(id: string): string {
  return areaOf(id)?.label ?? SIDEBAR.find((group) => group.entries.includes(id))?.label ?? "";
}

/**
 * Pins and hidden entries are saved as page addresses. An entry is hidden when all its pages are, and pinned when any
 * is, so choices saved before pages were grouped never take a page away.
 */
export const isEntryHidden = (entry: SidebarEntry, hiddenHrefs: readonly string[]) =>
  entry.pages.every((page) => hiddenHrefs.includes(page.href));
export const isEntryPinned = (entry: SidebarEntry, pinnedHrefs: readonly string[]) =>
  entry.pages.some((page) => pinnedHrefs.includes(page.href));

/** `hrefs` with every page of `entry` added or removed. */
export function withEntry(hrefs: readonly string[], entry: SidebarEntry, included: boolean): string[] {
  const own = entry.pages.map((page) => page.href);
  const others = hrefs.filter((href) => !own.includes(href));
  return included ? [...others, ...own] : others;
}

/** The secondary menu's sections an audience may see; empty sections are dropped. */
export function visibleSections(menu: SecondaryMenu, basePath: string, audience: NavAudience): SecondarySection[] {
  return menu.sections
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => isSecondaryVisible(item, basePath, audience)),
    }))
    .filter((section) => section.items.length > 0);
}

/**
 * The active secondary item: same path, then the matching `?tab=`, then the matching `#hash`. An unknown or absent
 * tab/hash falls back to the item for the bare path, so every page in the menu has exactly one active entry.
 */
export function activeSecondaryId(
  menu: SecondaryMenu,
  basePath: string,
  location: { pathname: string; tab?: string | null; hash?: string | null },
): string | null {
  const items = menu.sections.flatMap((section) => section.items);
  const samePath = items
    .map((item) => ({ item, parsed: parseHref(item.href, basePath) }))
    .filter(({ parsed }) => parsed.path === location.pathname);
  if (samePath.length === 0) return null;
  const tab = location.tab ?? null;
  const hash = location.hash ? location.hash.replace(/^#/, "") : null;
  const byTab = tab ? samePath.find(({ parsed }) => parsed.tab === tab) : undefined;
  if (byTab) return byTab.item.id;
  const byHash = hash ? samePath.find(({ parsed }) => parsed.hash === hash) : undefined;
  if (byHash) return byHash.item.id;
  const bare = samePath.find(({ parsed }) => parsed.tab === null && parsed.hash === null);
  return (bare ?? samePath[0]!).item.id;
}

export interface CommandEntry {
  icon: PrimaryItem["icon"];
  label: string;
  category: string;
  href: string;
  keywords: string;
}

/** The command palette: every visible place and task, labelled exactly as in the menus. In-page anchors are left out. */
export function commandEntries(audience: NavAudience): CommandEntry[] {
  const entries: CommandEntry[] = [];
  const seen = new Set<string>();
  const push = (icon: PrimaryItem["icon"], label: string, category: string, href: string, keywords = "") => {
    if (seen.has(href)) return;
    seen.add(href);
    entries.push({ icon, label, category, href, keywords });
  };
  for (const item of [...PRIMARY_NAV, SETTINGS_NAV]) {
    const isSettings = item === SETTINGS_NAV;
    if (!isSettings && !isPrimaryVisible(item, audience)) continue;
    const category = isSettings ? "Settings" : categoryOf(item.id);
    if (!isSettings) push(item.icon, item.label, category, item.href, item.keywords);
    const moduleName = isSettings ? "Settings" : item.label;
    for (const section of item.secondary ? visibleSections(item.secondary, item.href, audience) : []) {
      for (const child of section.items) {
        if (parseHref(child.href, item.href).hash !== null) continue;
        push(child.icon ?? item.icon, child.label, moduleName, child.href, child.keywords);
      }
    }
    for (const action of item.paletteActions ?? []) {
      if (isSecondaryVisible(action, item.href, audience))
        push(action.icon ?? item.icon, action.label, item.label, action.href, action.keywords);
    }
  }
  return entries;
}

/** The sidebar as Settings › Appearance & menu lists it, with which entries always show. */
export function customizableGroups(audience: NavAudience) {
  return visiblePrimaryGroups(audience).map((group) => ({
    label: group.label ?? "Menu",
    entries: group.entries.map((entry) => ({
      entry,
      locked: entry.pages.some((page) => LOCKED_NAV_HREFS.has(page.href)),
    })),
  }));
}

/** The mobile bottom bar: members and trainers get their self-service set (server only), everyone else the desk set. */
export function mobileShortcuts(audience: NavAudience): PrimaryItem[] {
  const selfService = !isDemoMode() && startsInPortal(audience.can);
  const ids: readonly string[] = selfService ? MOBILE_SHORTCUTS.selfService : MOBILE_SHORTCUTS.staff;
  return ids
    .map((id) => PRIMARY_NAV.find((item) => item.id === id))
    .filter((item): item is PrimaryItem => Boolean(item) && isPrimaryVisible(item!, audience));
}

/** The label a Back link to `href` should carry: the owning module's name, or "Back" when nothing owns it. */
export function backLabelFor(href: string): string {
  const path = parseHref(href).path;
  const owner = ownerOf(path);
  if (!owner) return "Back";
  if (path === owner.href) return owner.label;
  const child = owner.secondary?.sections
    .flatMap((section) => section.items)
    .find((item) => parseHref(item.href, owner.href).path === path && !item.href.includes("?"));
  return child?.label ?? owner.label;
}

export interface RelatedPage {
  href: string;
  label: string;
}

/** Finds the entry for a related-page href: a primary item, an entry of a secondary menu, or a view of a page. */
function relatedEntry(href: string, audience: NavAudience): RelatedPage | null {
  const primary = PRIMARY_NAV.find((item) => item.href === href);
  if (primary) return isPrimaryVisible(primary, audience) ? { href, label: primary.label } : null;
  for (const owner of ROUTE_OWNERS) {
    for (const section of owner.secondary?.sections ?? []) {
      const item = section.items.find((entry) => entry.href === href);
      if (item) return isSecondaryVisible(item, owner.href, audience) ? { href, label: item.label } : null;
    }
  }
  const view = RELATED_VIEWS.find((entry) => entry.href === href);
  return view && isSecondaryVisible(view, "", audience) ? { href, label: view.label } : null;
}

/**
 * The other pages of the workflows `page` belongs to (`RELATED_SETS`) that this audience can open, in set order,
 * each once. Pages of the module's own secondary menu are left out: they are already beside the content. `page` is a
 * route, or `/members?tab=…` for a Members tab.
 */
export function relatedPages(page: string, audience: NavAudience): RelatedPage[] {
  const seen = new Set<string>([page]);
  const result: RelatedPage[] = [];
  const owner = ownerOf(parseHref(page).path);
  const beside = owner?.secondary
    ? [owner.href, ...owner.secondary.sections.flatMap((s) => s.items.map((i) => i.href))]
    : [];
  for (const set of RELATED_SETS) {
    if (!set.pages.includes(page)) continue;
    for (const href of set.pages) {
      if (seen.has(href) || beside.includes(href)) continue;
      seen.add(href);
      const entry = relatedEntry(href, audience);
      if (entry) result.push(entry);
    }
  }
  return result;
}

/**
 * The tabs under the title of a page in a sidebar area: every page of the area this audience can open, itself
 * included. Null when there is nothing to switch to.
 */
export function siblingTabs(page: string, audience: NavAudience): { label: string; pages: RelatedPage[] } | null {
  const own = PRIMARY_NAV.find((item) => item.href === page);
  const area = own && areaOf(own.id);
  if (!area) return null;
  const pages = visiblePages(area.pages, audience).map(({ href, label }) => ({ href, label }));
  return pages.length > 1 && pages.some((entry) => entry.href === page) ? { label: area.label, pages } : null;
}

/**
 * The title of a page that is a tab: the name of the sidebar entry it sits under, so the highlighted entry and the
 * title always say the same and the tab says which page it is. Null for every other page (a record, a form), which
 * keeps its own title. `page` is a route.
 */
export function menuTitle(page: string, audience: NavAudience): string | null {
  const siblings = siblingTabs(page, audience);
  if (siblings) return siblings.label;
  const owner = ownerOf(page);
  if (!owner?.secondary || (owner !== SETTINGS_NAV && !isPrimaryVisible(owner, audience))) return null;
  const isTab = visibleSections(owner.secondary, owner.href, audience).some(
    (section) =>
      section.kind === "destinations" && section.items.some((item) => parseHref(item.href, owner.href).path === page),
  );
  return isTab ? owner.label : null;
}

/** The page each audience starts from: the gym desk, or the portal for trainers and members. */
export function homePage(audience: NavAudience): RelatedPage | null {
  for (const id of ["overview", "portal"]) {
    const item = PRIMARY_NAV.find((entry) => entry.id === id);
    if (item && isPrimaryVisible(item, audience)) return { href: item.href, label: item.label };
  }
  return null;
}

export interface TrailItem {
  label: string;
  /** Absent on the current page (the last item). */
  href?: string;
}

/**
 * Where a page sits, from the home page down to itself ("Gym desk › Members › Asha Rao"). Every page gets one, so
 * every page has a way back; only the home page itself has none. A screen that knows more than the menus do passes
 * `breadcrumbs` (it then only gains the home page in front) or `backHref` for a parent that is not a menu entry.
 */
export function pageTrail(
  page: {
    title: string;
    pathname: string;
    backHref?: string;
    backLabel?: string;
    breadcrumbs?: readonly TrailItem[];
  },
  audience: NavAudience,
): TrailItem[] {
  const home = homePage(audience);
  if (home && page.pathname === home.href) return [];
  const parents: TrailItem[] = [];
  const add = (href: string, label: string) => {
    if (!parents.some((item) => item.href === href)) parents.push({ href, label });
  };
  if (home) add(home.href, home.label);
  if (page.breadcrumbs && page.breadcrumbs.length > 0) {
    for (const item of page.breadcrumbs.slice(0, -1)) {
      if (item.href) add(item.href, item.label);
      else parents.push(item);
    }
    return [...parents, page.breadcrumbs[page.breadcrumbs.length - 1]!];
  }
  const owner = ownerOf(page.pathname);
  const isOwnerPage = owner?.href === page.pathname && page.backHref !== owner.href;
  if (owner && !isOwnerPage && canSeePath(owner.href, audience)) add(owner.href, owner.label);
  if (page.backHref) add(page.backHref, page.backLabel ?? backLabelFor(page.backHref));
  return parents.length > 0 ? [...parents, { label: page.title }] : [];
}
