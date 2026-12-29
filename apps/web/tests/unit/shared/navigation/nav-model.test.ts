import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ROUTE_PERMISSIONS, canAccessRoute as canOpen } from "@/shared/auth/route-access";
import {
  ATTENDANCE_MENU,
  CLASSES_MENU,
  MEMBERS_MENU,
  PRIMARY_NAV,
  RELATED_SETS,
  RELATED_VIEWS,
  SETTINGS_MENU,
  SETTINGS_NAV,
  SIDEBAR,
  headerAction,
  type SecondaryMenu,
} from "@/shared/navigation/nav-config";
import {
  ROUTE_OWNERS,
  activeSecondaryId,
  backLabelFor,
  commandEntries,
  customizableGroups,
  isEntryHidden,
  isEntryPinned,
  isPrimaryVisible,
  mobileShortcuts,
  ownerOf,
  pageTrail,
  parseHref,
  relatedPages,
  menuTitle,
  siblingTabs,
  visiblePrimaryGroups,
  visibleSections,
  withEntry,
  type NavAudience,
} from "@/shared/navigation/nav-model";
import { audienceOf } from "../../../support/permissions";
import { ROLE_PRESETS, createDefaultPreferences } from "@/shared/customization/preferences-model";

afterEach(() => vi.unstubAllEnvs());

type AppRole = "owner" | "manager" | "reception" | "trainer" | "member";
const canAccessRoute = (pathname: string, role: AppRole) => canOpen(pathname, audienceOf(role).can);
const ROLES: AppRole[] = ["owner", "manager", "reception", "trainer", "member"];
const PUBLIC_ROUTES = new Set(["/login", "/setup", "/invitation", "/403", "/404", "/offline"]);
const SETTINGS_SECTIONS = ["all", "branch", "locations", "desk", "appearance", "integrations", "team", "account"];

/** Every page route under src/app, with route groups removed and `[section]` expanded. */
function appRoutes(): string[] {
  const root = path.resolve(import.meta.dirname, "../../../../src/app");
  const routes: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name === "page.tsx") {
        const route =
          "/" +
          path
            .relative(root, dir)
            .split(path.sep)
            .filter((part) => part && !part.startsWith("("))
            .join("/");
        if (route.includes("[section]")) {
          for (const section of SETTINGS_SECTIONS) routes.push(route.replace("[section]", section));
        } else routes.push(route);
      }
    }
  };
  walk(root);
  return routes;
}

const ROUTES = appRoutes();
const MENUS: [SecondaryMenu, string][] = [
  [MEMBERS_MENU, "/members"],
  [ATTENDANCE_MENU, "/attendance"],
  [CLASSES_MENU, "/classes"],
  [SETTINGS_MENU, "/settings"],
];

describe("route ownership", () => {
  it("finds the app's pages", () => {
    expect(ROUTES.length).toBeGreaterThan(40);
    expect(ROUTES).toContain("/members/view");
  });

  it("gives every app page exactly one owning primary item", () => {
    for (const route of ROUTES) {
      if (route === "/" || PUBLIC_ROUTES.has(route)) {
        expect(ownerOf(route), route).toBeNull();
        continue;
      }
      const owners = ROUTE_OWNERS.filter((item) =>
        (item.owns ?? [item.href]).some((prefix) => route === prefix || route.startsWith(`${prefix}/`)),
      );
      expect(owners.length, `${route} owners`).toBeGreaterThan(0);
      expect(ownerOf(route), route).not.toBeNull();
    }
  });

  it("puts detail pages and flows under the module that owns them", () => {
    expect(ownerOf("/members/view")?.id).toBe("members");
    expect(ownerOf("/members/history")?.id).toBe("members");
    expect(ownerOf("/members/import")?.id).toBe("members");
    expect(ownerOf("/enroll/plan")?.id).toBe("members");
    expect(ownerOf("/leads")?.id).toBe("members");
    expect(ownerOf("/leads/view")?.id).toBe("members");
    expect(ownerOf("/billing/invoices/view")?.id).toBe("billing");
    expect(ownerOf("/billing/pay-now")?.id).toBe("billing");
    expect(ownerOf("/attendance/devices")?.id).toBe("attendance");
    expect(ownerOf("/classes/new")?.id).toBe("classes");
    expect(ownerOf("/trainers/view")?.id).toBe("trainers");
    expect(ownerOf("/settings/branch")?.id).toBe("settings");
    expect(ownerOf("/my-account")?.id).toBe("settings");
    expect(ownerOf("/admin/reconciliation")?.id).toBe("reconciliation");
  });
});

describe("a way back from every page", () => {
  const labels = (pathname: string, audience: NavAudience, more: object = {}) =>
    pageTrail({ title: "This page", pathname, ...more }, audience).map((item) => item.label);

  it("gives every page a trail that starts at the viewer's home page and ends with the page itself", () => {
    for (const role of ROLES) {
      const home = role === "owner" || role === "manager" || role === "reception" ? "/overview" : "/portal";
      for (const route of ROUTES) {
        if (route === "/" || route === home || !canAccessRoute(route, role)) continue;
        const trail = pageTrail({ title: "This page", pathname: route }, audienceOf(role));
        expect(trail.length, `${role} ${route}`).toBeGreaterThan(1);
        expect(trail[0]!.href, `${role} ${route}`).toBe(home);
        expect(trail.at(-1), `${role} ${route}`).toEqual({ label: "This page" });
        for (const item of trail.slice(0, -1)) expect(canAccessRoute(parseHref(item.href!).path, role)).toBe(true);
      }
      expect(pageTrail({ title: "Home", pathname: home }, audienceOf(role))).toEqual([]);
    }
  });

  it("names the module, then the parent the screen gives, without repeating either", () => {
    const owner: NavAudience = audienceOf("owner");
    expect(labels("/billing", owner)).toEqual(["Gym desk", "This page"]);
    expect(labels("/billing/pay-now", owner)).toEqual(["Gym desk", "Payments & invoices", "This page"]);
    expect(labels("/billing/pay-now", owner, { backHref: "/billing" })).toEqual([
      "Gym desk",
      "Payments & invoices",
      "This page",
    ]);
    // A Members tab is not the directory, so it leads back to it.
    expect(labels("/members", owner, { backHref: "/members" })).toEqual(["Gym desk", "Members", "This page"]);
    expect(labels("/members/history", owner, { backHref: "/members/view?id=m1", backLabel: "Member profile" })).toEqual(
      ["Gym desk", "Members", "Member profile", "This page"],
    );
    expect(
      labels("/leads/view", owner, {
        breadcrumbs: [
          { label: "Members", href: "/members" },
          { label: "Enquiries", href: "/leads" },
          { label: "Asha Rao" },
        ],
      }),
    ).toEqual(["Gym desk", "Members", "Enquiries", "Asha Rao"]);
  });

  it("shows only the given parent to someone who is not signed in", () => {
    expect(labels("/404", { can: () => false }, { backHref: "/login", backLabel: "Sign in" })).toEqual([
      "Sign in",
      "This page",
    ]);
  });
});

describe("no broken or duplicate entries", () => {
  it("links every primary item, secondary page and palette action to an existing route", () => {
    const hrefs = [
      ...PRIMARY_NAV.map((item) => item.href),
      ...PRIMARY_NAV.flatMap((item) => (item.paletteActions ?? []).map((action) => action.href)),
      ...MENUS.flatMap(([menu, base]) =>
        menu.sections.flatMap((section) => section.items.map((item) => parseHref(item.href, base).path)),
      ),
    ];
    for (const href of hrefs) expect(ROUTES, href).toContain(parseHref(href).path);
  });

  it("has no Integrations entry: each connection is set up where it is used", () => {
    const labels = [...PRIMARY_NAV, ...MENUS.flatMap(([menu]) => menu.sections.flatMap((s) => s.items))].map(
      (i) => i.label,
    );
    expect(labels).not.toContain("Integrations");
    expect(labels).toContain("Biometric devices");
  });

  it("lists each primary destination once", () => {
    const hrefs = PRIMARY_NAV.map((item) => item.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(new Set(PRIMARY_NAV.map((item) => item.id)).size).toBe(PRIMARY_NAV.length);
  });

  it("lists each secondary entry once and never links into another module", () => {
    for (const [menu, base] of MENUS) {
      const items = menu.sections.flatMap((section) => section.items);
      expect(new Set(items.map((item) => item.href)).size, menu.label).toBe(items.length);
      expect(new Set(items.map((item) => item.id)).size, menu.label).toBe(items.length);
      const owner = ownerOf(base);
      for (const item of items) {
        expect(ownerOf(parseHref(item.href, base).path)?.id, `${menu.label}:${item.id}`).toBe(owner?.id);
      }
    }
  });

  it("keeps Import members out of the primary sidebar (it is a Members quick action)", () => {
    expect(PRIMARY_NAV.some((item) => item.href === "/members/import")).toBe(false);
    const actions = MEMBERS_MENU.sections.find((section) => section.kind === "actions")!;
    expect(actions.items.map((item) => item.href)).toContain("/members/import");
  });
});

describe("permissions", () => {
  it("shows a primary item exactly when the route guard lets the role open it", () => {
    for (const role of ROLES) {
      for (const item of PRIMARY_NAV) {
        expect(isPrimaryVisible(item, audienceOf(role)), `${role} ${item.href}`).toBe(canAccessRoute(item.href, role));
      }
    }
  });

  it("never offers a secondary entry or palette entry the role can't open", () => {
    for (const role of ROLES) {
      for (const [menu, base] of MENUS) {
        for (const section of visibleSections(menu, base, audienceOf(role))) {
          for (const item of section.items) {
            expect(canAccessRoute(parseHref(item.href, base).path, role), `${role} ${item.href}`).toBe(true);
          }
        }
      }
      for (const entry of commandEntries(audienceOf(role))) {
        expect(canAccessRoute(parseHref(entry.href).path, role), `${role} palette ${entry.href}`).toBe(true);
      }
      for (const { entry } of customizableGroups(audienceOf(role)).flatMap((group) => group.entries)) {
        for (const page of entry.pages) expect(canAccessRoute(page.href, role), `${role} ${page.href}`).toBe(true);
      }
    }
  });

  it("narrows desk-only Members tabs and the management-only import", () => {
    const ids = (role: AppRole) =>
      visibleSections(MEMBERS_MENU, "/members", audienceOf(role)).flatMap((s) => s.items.map((i) => i.id));
    expect(ids("trainer")).toEqual(["directory"]);
    expect(ids("reception")).not.toContain("import");
    expect(ids("manager")).toContain("import");
  });

  it("hides server-only screens in Demo Mode", () => {
    vi.stubEnv("NEXT_PUBLIC_FORGE_MODE", "demo");
    const demoHrefs = visiblePrimaryGroups(audienceOf("owner")).flatMap((g) =>
      g.entries.flatMap((entry) => entry.pages.map((page) => page.href)),
    );
    for (const item of PRIMARY_NAV.filter((i) => i.serverOnly)) expect(demoHrefs).not.toContain(item.href);
    const demoMembers = visibleSections(MEMBERS_MENU, "/members", audienceOf("owner")).flatMap((s) =>
      s.items.map((i) => i.id),
    );
    expect(demoMembers).not.toContain("leads");
    expect(demoMembers).not.toContain("import");
    const demoAttendance = visibleSections(ATTENDANCE_MENU, "/attendance", audienceOf("owner")).flatMap((s) =>
      s.items.map((i) => i.id),
    );
    expect(demoAttendance).toEqual(["check-in", "activity-log", "renewals", "messages"]);
  });

  it("drops groups a role has nothing in", () => {
    const trainerGroups = visiblePrimaryGroups(audienceOf("trainer")).map((g) => g.label);
    expect(trainerGroups).not.toContain("Management");
  });
});

describe("active entry", () => {
  it("picks one Members entry for every tab, falling back to Directory", () => {
    const at = (pathname: string, tab?: string) => activeSecondaryId(MEMBERS_MENU, "/members", { pathname, tab });
    expect(at("/members")).toBe("directory");
    expect(at("/members", "account")).toBe("account");
    expect(at("/members/new")).toBe("add");
    expect(at("/members", "payments")).toBe("directory");
    // Inactive members are a view of the Directory, not an entry of their own.
    expect(at("/members", "inactive")).toBe("directory");
    expect(at("/leads/new")).toBe("enquiry");
    expect(at("/members/import")).toBe("import");
    expect(at("/leads")).toBe("leads");
    expect(at("/members/view")).toBeNull();
  });

  it("follows the hash on Attendance, starting at the first section", () => {
    const at = (hash?: string) => activeSecondaryId(ATTENDANCE_MENU, "/attendance", { pathname: "/attendance", hash });
    expect(at()).toBe("occupancy");
    expect(at("#check-in")).toBe("check-in");
    expect(at("#activity-log")).toBe("activity-log");
    expect(at("#unknown")).toBe("occupancy");
  });

  it("marks the Settings section being viewed", () => {
    const at = (pathname: string) => activeSecondaryId(SETTINGS_MENU, "/settings", { pathname });
    expect(at("/settings")).toBe("hub");
    expect(at("/settings/branch")).toBe("branch");
    expect(at("/settings/account")).toBe("account");
  });
});

describe("command palette, mobile bar and Back labels", () => {
  it("builds the palette from the config with one entry per destination and no in-page anchors", () => {
    const entries = commandEntries(audienceOf("owner"));
    const hrefs = entries.map((e) => e.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(hrefs.some((h) => h.includes("#"))).toBe(false);
    expect(hrefs).toEqual(expect.arrayContaining(["/members", "/leads", "/members/import", "/classes/new"]));
    expect(hrefs).toContain(SETTINGS_NAV.href);
    expect(entries.find((e) => e.href === "/leads")?.category).toBe("Members");
  });

  it("gives the desk its four shortcuts and members their self-service set", () => {
    expect(mobileShortcuts(audienceOf("reception")).map((i) => i.href)).toEqual([
      "/overview",
      "/members",
      "/attendance",
      "/classes",
    ]);
    expect(mobileShortcuts(audienceOf("member")).map((i) => i.href)).toEqual([
      "/portal",
      "/workouts",
      "/assessments",
      "/classes",
    ]);
    vi.stubEnv("NEXT_PUBLIC_FORGE_MODE", "demo");
    // A demo member can't open the desk screens, so only Classes remains.
    expect(mobileShortcuts(audienceOf("member")).map((i) => i.href)).toEqual(["/classes"]);
  });

  it("names Back links after the place they return to", () => {
    expect(backLabelFor("/members")).toBe("Members");
    expect(backLabelFor("/leads")).toBe("Enquiries");
    expect(backLabelFor("/billing")).toBe("Payments & invoices");
    expect(backLabelFor("/settings")).toBe("Settings");
    expect(backLabelFor("/nowhere")).toBe("Back");
  });
});

describe("hierarchy (docs/architecture/navigation-review.md §7)", () => {
  const labels = (role: AppRole) =>
    visiblePrimaryGroups(audienceOf(role)).map((g) => [g.label, g.entries.map((entry) => entry.label)]);

  it("puts every page in the sidebar exactly once: as an entry or as a tab of one, never both", () => {
    const pages = SIDEBAR.flatMap((group) =>
      group.entries.flatMap((entry) => (typeof entry === "string" ? [entry] : entry.pages)),
    );
    expect([...pages].sort()).toEqual(PRIMARY_NAV.map((item) => item.id).sort());
    for (const role of ROLES) {
      const hrefs = visiblePrimaryGroups(audienceOf(role)).flatMap((g) => g.entries.map((entry) => entry.href));
      const tabs = hrefs.flatMap((href) => siblingTabs(href, audienceOf(role))?.pages.slice(1) ?? []);
      for (const tab of tabs) expect(hrefs, `${role} ${tab.label}`).not.toContain(tab.href);
    }
  });

  it("gives the owner ten entries, the daily ones first", () => {
    expect(labels("owner")).toEqual([
      ["Front desk", ["Gym desk", "Attendance", "Members", "Classes"]],
      ["Operations", ["Finance", "Shop & stock", "Team", "Notices & feedback"]],
      ["Management", ["Insights", "Administration"]],
    ]);
  });

  it("calls an area by its page's own name when that is the only one the viewer may open", () => {
    expect(labels("reception")).toEqual([
      ["Front desk", ["Gym desk", "Attendance", "Members", "Classes"]],
      ["Operations", ["Payments & invoices", "Shop & stock", "Team", "Notices & feedback"]],
    ]);
    expect(labels("trainer")).toEqual([
      ["Front desk", ["Members", "Classes"]],
      ["Operations", ["Equipment", "Shifts", "Announcements"]],
      ["Training", ["Portal", "Workouts", "Assessments"]],
    ]);
    expect(siblingTabs("/shifts", audienceOf("trainer"))).toBeNull();
  });

  it("shows the other pages of an area as tabs, only those the viewer may open", () => {
    const tabs = (page: string, role: AppRole) => siblingTabs(page, audienceOf(role))?.pages.map((tab) => tab.label);
    expect(tabs("/audit", "owner")).toEqual(["Analytics", "Reports & exports", "Audit log"]);
    expect(tabs("/insights", "manager")).toEqual(["Analytics", "Reports & exports"]);
    expect(tabs("/billing", "owner")).toEqual(["Payments & invoices", "Expenses", "Reconciliation"]);
    expect(tabs("/billing", "reception")).toBeUndefined();
    expect(tabs("/counter", "reception")).toEqual(["Counter sales", "Inventory"]);
    expect(tabs("/trainers", "manager")).toEqual(["Trainers", "Shifts", "Staff accounts"]);
    expect(tabs("/complaints", "reception")).toEqual(["Announcements", "Complaints"]);
    expect(tabs("/retention", "owner")).toEqual(["Branches", "Approvals", "Health data & privacy"]);
    // Modules with a menu of their own, and a page's detail pages, have none.
    expect(tabs("/members", "owner")).toBeUndefined();
    expect(tabs("/billing/pay-now", "owner")).toBeUndefined();
  });

  it("gives every tab the title of the sidebar entry that is highlighted for it", () => {
    const owner = audienceOf("owner");
    for (const entry of visiblePrimaryGroups(owner).flatMap((group) => group.entries)) {
      if (entry.pages.length < 2) continue;
      for (const page of entry.pages) expect(menuTitle(page.href, owner), page.href).toBe(entry.label);
    }
    expect(menuTitle("/leads", owner)).toBe("Members");
    expect(menuTitle("/messages", owner)).toBe("Attendance");
    expect(menuTitle("/settings/branch", owner)).toBe("Settings");
    // Someone with one page of an area has it in the sidebar under its own name.
    expect(menuTitle("/shifts", audienceOf("trainer"))).toBeNull();
    // Records and forms keep their own titles.
    for (const page of ["/members/view", "/members/new", "/billing/invoices/view", "/leads/new", "/overview"])
      expect(menuTitle(page, owner), page).toBeNull();
  });

  it("keeps an area in the sidebar until all its pages are hidden, and pins it when any is", () => {
    const finance = visiblePrimaryGroups(audienceOf("owner"))
      .flatMap((g) => g.entries)
      .find((entry) => entry.id === "finance")!;
    expect(isEntryHidden(finance, ["/expenses"])).toBe(false);
    const hidden = withEntry(["/classes"], finance, true);
    expect(hidden).toEqual(["/classes", "/billing", "/expenses", "/admin/reconciliation"]);
    expect(isEntryHidden(finance, hidden)).toBe(true);
    expect(withEntry(hidden, finance, false)).toEqual(["/classes"]);
    expect(isEntryPinned(finance, ["/expenses"])).toBe(true);
    expect(isEntryPinned(finance, ["/classes"])).toBe(false);
  });

  it("hides whole entries in the role presets, never part of one", () => {
    const left = (preset: keyof typeof ROLE_PRESETS) => {
      const { hiddenHrefs } = ROLE_PRESETS[preset].apply(createDefaultPreferences()).nav;
      const entries = visiblePrimaryGroups(audienceOf("owner")).flatMap((g) => g.entries);
      for (const entry of entries) {
        const hidden = entry.pages.filter((page) => hiddenHrefs.includes(page.href)).length;
        expect([0, entry.pages.length], `${preset} ${entry.label}`).toContain(hidden);
      }
      return entries.filter((entry) => isEntryHidden(entry, hiddenHrefs)).map((entry) => entry.label);
    };
    expect(left("default")).toEqual([]);
    expect(left("owner_executive")).toEqual([]);
    expect(left("front_desk")).toEqual(["Insights", "Administration"]);
    expect(left("trainer_floor")).toEqual(["Finance", "Insights", "Administration"]);
  });

  it("uses the plain labels people asked for", () => {
    const label = (id: string) => PRIMARY_NAV.find((item) => item.id === id)?.label;
    expect(label("retention")).toBe("Health data & privacy");
    expect(label("counter")).toBe("Counter sales");
    expect(label("accounts")).toBe("Staff accounts");
    expect(label("reports")).toBe("Reports & exports");
    const members = MEMBERS_MENU.sections.flatMap((section) => section.items);
    expect(members.find((item) => item.id === "account")?.label).toBe("Member accounts");
    expect(members.find((item) => item.href === "/plans")?.label).toBe("Membership plans");
    expect(members.find((item) => item.id === "issues")?.label).toBe("Issues");
    const settings = SETTINGS_MENU.sections.flatMap((section) => section.items);
    expect(settings.find((item) => item.id === "locations")).toBeUndefined();
    expect(settings.find((item) => item.id === "hub")?.label).toBe("All settings");
  });

  it("gives members one short list without headings", () => {
    const groups = visiblePrimaryGroups(audienceOf("member"));
    expect(groups).toHaveLength(1);
    expect(groups[0]!.label).toBeNull();
    expect(groups[0]!.entries.map((entry) => entry.id)).toEqual([
      "portal",
      "classes",
      "workouts",
      "assessments",
      "announcements",
    ]);
    // Trainers keep their headings: they also see Members and the floor.
    expect(visiblePrimaryGroups(audienceOf("trainer")).every((g) => g.label !== null)).toBe(true);
  });

  it("splits Settings into this branch and personal, with no duplicate of a sidebar page", () => {
    expect(SETTINGS_MENU.sections.map((section) => section.title)).toEqual([
      "Overview",
      "This branch",
      "Organization",
      "Personal",
    ]);
    const primary = new Set(PRIMARY_NAV.map((item) => item.href));
    for (const item of SETTINGS_MENU.sections.flatMap((section) => section.items)) {
      expect(primary.has(parseHref(item.href, "/settings").path), item.id).toBe(false);
    }
    // Team & compliance left the menu; its address still exists and keeps its guard.
    expect(SETTINGS_MENU.sections.flatMap((section) => section.items).some((item) => item.id === "team")).toBe(false);
    expect(ROUTES).toContain("/settings/team");
    expect(ROUTE_PERMISSIONS["/settings/team"]).toBe("accounts.read");
  });

  it("puts New enquiry in the header, and Enroll and pay as the only button on the Members bar", () => {
    expect(headerAction()).toEqual({
      label: "New enquiry",
      href: "/leads/new",
    });
    // Demo Mode has no enquiries.
    vi.stubEnv("NEXT_PUBLIC_FORGE_MODE", "demo");
    expect(headerAction()).toEqual({
      label: "Enroll and pay",
      href: "/members/new",
    });
    const items = [MEMBERS_MENU, CLASSES_MENU].flatMap((menu) => menu.sections.flatMap((section) => section.items));
    expect(items.filter((item) => item.ownButton).map((item) => item.href)).toEqual(["/leads/new", "/classes/new"]);
    expect(items.filter((item) => item.barButton).map((item) => [item.label, item.href, item.barButton])).toEqual([
      ["Enroll and pay", "/members/new", "primary"],
    ]);
  });

  it("has one Enroll and pay flow, and no menu entry for inactive members", () => {
    const items = MEMBERS_MENU.sections.flatMap((section) => section.items);
    expect(items.find((item) => item.id === "add")).toMatchObject({ label: "Enroll and pay", href: "/members/new" });
    expect(items.some((item) => item.label === "Inactive members")).toBe(false);
    expect(items.some((item) => item.href === "/enroll" || item.id === "enroll")).toBe(false);
  });

  it("files palette entries under their area, or their sidebar heading", () => {
    const entries = commandEntries(audienceOf("owner"));
    expect(entries.find((e) => e.href === "/billing")?.category).toBe("Finance");
    expect(entries.find((e) => e.href === "/audit")?.category).toBe("Insights");
    expect(entries.find((e) => e.href === "/classes")?.category).toBe("Front desk");
    expect(entries.find((e) => e.href === "/renewals")?.category).toBe("Attendance");
    const trainer = commandEntries(audienceOf("trainer"));
    expect(trainer.find((e) => e.href === "/portal")?.category).toBe("Training");
  });
});

describe("related pages (navigation-review.md §4.6)", () => {
  const labels = (page: string, role: AppRole) => relatedPages(page, audienceOf(role)).map((p) => p.label);

  it("names only pages or views the menus lead to, and every set links at least two of them", () => {
    const owners = [...PRIMARY_NAV, SETTINGS_NAV];
    const known = new Set([
      ...PRIMARY_NAV.map((item) => item.href),
      ...RELATED_VIEWS.map((item) => item.href),
      ...owners.flatMap((item) =>
        (item.secondary?.sections ?? []).flatMap((section) => section.items.map((i) => i.href)),
      ),
    ]);
    for (const set of RELATED_SETS) {
      expect(set.pages.length, set.id).toBeGreaterThanOrEqual(2);
      expect(new Set(set.pages).size, set.id).toBe(set.pages.length);
      for (const page of set.pages) expect(known, `${set.id}: ${page}`).toContain(page);
    }
  });

  it("keeps health data out of the staff pages (decided: it stays with the member and their trainer)", () => {
    expect(RELATED_SETS.flatMap((set) => set.pages)).not.toContain("/assessments");
    expect(RELATED_SETS.flatMap((set) => set.pages)).not.toContain("/workouts");
  });

  it("never links to a page that is already a tab or a sidebar entry beside it", () => {
    for (const page of ["/counter", "/admin/reconciliation", "/trainers", "/classes", "/reports"]) {
      expect(labels(page, "owner"), page).toEqual([]);
    }
  });

  it("links renewals, door access and privacy requests across modules", () => {
    expect(labels("/renewals", "reception")).toEqual(["Inactive members"]);
    // Messages sits beside Renewals in the Attendance menu, so it is not linked a second time.
    expect(labels("/renewals", "manager")).toEqual(["Inactive members"]);
    expect(labels("/members?status=not_active", "reception")).toEqual(["Renewals"]);
    expect(labels("/members?status=not_active", "manager")).toEqual(["Renewals", "Messages"]);
    expect(labels("/attendance", "manager")).toEqual(["Issues"]);
    expect(labels("/attendance/punches", "reception")).toEqual(["Issues"]);
    expect(labels("/members?tab=issues", "owner")).toEqual([
      "Attendance",
      "Door punches",
      "Biometric devices",
      "Health data & privacy",
    ]);
    expect(labels("/retention", "owner")).toEqual(["Issues"]);
    expect(labels("/shifts", "trainer")).toEqual([]);
    expect(labels("/overview", "owner")).toEqual([]);
  });
});
