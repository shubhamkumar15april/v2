import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ROUTE_ROLES, canAccessRoute, type AppRole } from "@/shared/auth/route-access";
import {
  ATTENDANCE_MENU,
  CLASSES_MENU,
  MEMBERS_MENU,
  NAV_GROUPS,
  PRIMARY_NAV,
  RELATED_SETS,
  RELATED_VIEWS,
  SETTINGS_MENU,
  SETTINGS_NAV,
  headerAction,
  type SecondaryMenu,
} from "@/shared/navigation/nav-config";
import {
  ROUTE_OWNERS,
  activeSecondaryId,
  backLabelFor,
  commandEntries,
  customizableItems,
  isPrimaryVisible,
  mobileShortcuts,
  ownerOf,
  pageTrail,
  parseHref,
  relatedPages,
  visiblePrimaryGroups,
  visibleSections,
  type NavAudience,
} from "@/shared/navigation/nav-model";

const ROLES: AppRole[] = ["owner", "manager", "reception", "trainer", "member"];
const PUBLIC_ROUTES = new Set(["/login", "/setup", "/403", "/404", "/offline"]);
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
        const trail = pageTrail({ title: "This page", pathname: route }, { role, demo: false });
        expect(trail.length, `${role} ${route}`).toBeGreaterThan(1);
        expect(trail[0]!.href, `${role} ${route}`).toBe(home);
        expect(trail.at(-1), `${role} ${route}`).toEqual({ label: "This page" });
        for (const item of trail.slice(0, -1)) expect(canAccessRoute(parseHref(item.href!).path, role)).toBe(true);
      }
      expect(pageTrail({ title: "Home", pathname: home }, { role, demo: false })).toEqual([]);
    }
  });

  it("names the module, then the parent the screen gives, without repeating either", () => {
    const owner: NavAudience = { role: "owner", demo: false };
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
          { label: "Leads", href: "/leads" },
          { label: "Asha Rao" },
        ],
      }),
    ).toEqual(["Gym desk", "Members", "Leads", "Asha Rao"]);
  });

  it("shows only the given parent to someone who is not signed in", () => {
    expect(labels("/404", { role: null, demo: false }, { backHref: "/login", backLabel: "Sign in" })).toEqual([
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
        expect(isPrimaryVisible(item, { role, demo: false }), `${role} ${item.href}`).toBe(
          canAccessRoute(item.href, role),
        );
      }
    }
  });

  it("never offers a secondary entry or palette entry the role can't open", () => {
    for (const role of ROLES) {
      for (const [menu, base] of MENUS) {
        for (const section of visibleSections(menu, base, { role, demo: false })) {
          for (const item of section.items) {
            expect(canAccessRoute(parseHref(item.href, base).path, role), `${role} ${item.href}`).toBe(true);
          }
        }
      }
      for (const entry of commandEntries({ role, demo: false })) {
        expect(canAccessRoute(parseHref(entry.href).path, role), `${role} palette ${entry.href}`).toBe(true);
      }
      for (const { item } of customizableItems({ role, demo: false })) {
        expect(canAccessRoute(item.href, role), `${role} customize ${item.href}`).toBe(true);
      }
    }
  });

  it("narrows desk-only Members tabs and the management-only import", () => {
    const ids = (role: AppRole) =>
      visibleSections(MEMBERS_MENU, "/members", { role, demo: false }).flatMap((s) => s.items.map((i) => i.id));
    expect(ids("trainer")).toEqual(["directory"]);
    expect(ids("reception")).not.toContain("import");
    expect(ids("manager")).toContain("import");
  });

  it("hides server-only screens in Demo Mode", () => {
    const demoHrefs = visiblePrimaryGroups({ role: "owner", demo: true }).flatMap((g) => g.items.map((i) => i.href));
    for (const item of PRIMARY_NAV.filter((i) => i.serverOnly)) expect(demoHrefs).not.toContain(item.href);
    const demoMembers = visibleSections(MEMBERS_MENU, "/members", { role: "owner", demo: true }).flatMap((s) =>
      s.items.map((i) => i.id),
    );
    expect(demoMembers).not.toContain("leads");
    expect(demoMembers).not.toContain("import");
    const demoAttendance = visibleSections(ATTENDANCE_MENU, "/attendance", { role: "owner", demo: true }).flatMap((s) =>
      s.items.map((i) => i.id),
    );
    expect(demoAttendance).toEqual(["check-in", "activity-log", "renewals"]);
  });

  it("drops groups a role has nothing in", () => {
    const memberGroups = visiblePrimaryGroups({ role: "member", demo: false }).map((g) => g.group);
    expect(memberGroups).not.toContain("Administration");
    expect(memberGroups).not.toContain("Revenue");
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
    const entries = commandEntries({ role: "owner", demo: false });
    const hrefs = entries.map((e) => e.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(hrefs.some((h) => h.includes("#"))).toBe(false);
    expect(hrefs).toEqual(expect.arrayContaining(["/members", "/leads", "/members/import", "/classes/new"]));
    expect(hrefs).toContain(SETTINGS_NAV.href);
    expect(entries.find((e) => e.href === "/leads")?.category).toBe("Members");
  });

  it("gives the desk its four shortcuts and members their self-service set", () => {
    expect(mobileShortcuts({ role: "reception", demo: false }).map((i) => i.href)).toEqual([
      "/overview",
      "/members",
      "/attendance",
      "/classes",
    ]);
    expect(mobileShortcuts({ role: "member", demo: false }).map((i) => i.href)).toEqual([
      "/portal",
      "/workouts",
      "/assessments",
      "/classes",
    ]);
    // A demo member can't open the desk screens, so only Classes remains.
    expect(mobileShortcuts({ role: "member", demo: true }).map((i) => i.href)).toEqual(["/classes"]);
  });

  it("names Back links after the place they return to", () => {
    expect(backLabelFor("/members")).toBe("Members");
    expect(backLabelFor("/leads")).toBe("Leads");
    expect(backLabelFor("/billing")).toBe("Payments & invoices");
    expect(backLabelFor("/settings")).toBe("Settings");
    expect(backLabelFor("/nowhere")).toBe("Back");
  });
});

describe("hierarchy (docs/architecture/navigation-review.md §7)", () => {
  const ids = (role: AppRole) =>
    visiblePrimaryGroups({ role, demo: false }).map((g) => [g.label, g.items.map((item) => item.id)]);

  it("groups the owner's sidebar by job, most used first", () => {
    expect(ids("owner")).toEqual([
      ["Front desk", ["overview", "attendance", "members", "classes", "complaints"]],
      ["Finance", ["billing", "counter", "inventory", "expenses"]],
      ["Team & floor", ["trainers", "shifts", "announcements", "assets"]],
      ["Insights", ["insights", "reports"]],
      ["Administration", ["accounts", "branches", "audit", "retention", "reconciliation"]],
    ]);
  });

  it("gives trainers their floor and the Training set (Portal, Workouts, Assessments) together", () => {
    expect(ids("trainer")).toEqual([
      ["Front desk", ["members", "classes"]],
      ["Team & floor", ["shifts", "announcements", "assets"]],
      ["Training", ["portal", "workouts", "assessments"]],
    ]);
  });

  it("keeps every saved group key, so stored folds and role presets still apply", () => {
    for (const key of ["Operations", "Revenue", "Insights", "Training & Floor", "Administration"]) {
      expect(NAV_GROUPS).toContain(key);
    }
    expect(NAV_GROUPS).toEqual(["Operations", "Revenue", "Training & Floor", "Training", "Insights", "Administration"]);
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
    expect(settings.find((item) => item.id === "locations")?.label).toBe("Branches");
    expect(settings.find((item) => item.id === "hub")?.label).toBe("All settings");
  });

  it("gives members one short list without headings", () => {
    const groups = visiblePrimaryGroups({ role: "member", demo: false });
    expect(groups).toHaveLength(1);
    expect(groups[0]!.label).toBeNull();
    expect(groups[0]!.items.map((item) => item.id)).toEqual([
      "portal",
      "classes",
      "workouts",
      "assessments",
      "announcements",
    ]);
    // Trainers keep their headings: they also see Members and the floor.
    expect(visiblePrimaryGroups({ role: "trainer", demo: false }).every((g) => g.label !== null)).toBe(true);
  });

  it("splits Settings into this branch, all branches and personal, with no duplicate of a sidebar page", () => {
    expect(SETTINGS_MENU.sections.map((section) => section.title)).toEqual([
      "Overview",
      "This branch",
      "All branches",
      "Personal",
    ]);
    const primary = new Set(PRIMARY_NAV.map((item) => item.href));
    for (const item of SETTINGS_MENU.sections.flatMap((section) => section.items)) {
      expect(primary.has(parseHref(item.href, "/settings").path), item.id).toBe(false);
    }
    // Team & compliance left the menu; its address still exists and keeps its guard.
    expect(SETTINGS_MENU.sections.flatMap((section) => section.items).some((item) => item.id === "team")).toBe(false);
    expect(ROUTES).toContain("/settings/team");
    expect(ROUTE_ROLES["/settings/team"]).toEqual(["owner", "manager"]);
  });

  it("puts New enquiry in the header, and Enroll and pay as the only button on the Members bar", () => {
    expect(headerAction(false)).toEqual({ label: "New enquiry", href: "/leads/new" });
    // Demo Mode has no enquiries.
    expect(headerAction(true)).toEqual({ label: "Enroll and pay", href: "/members/new" });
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

  it("files palette entries under the group labels", () => {
    const entries = commandEntries({ role: "owner", demo: false });
    expect(entries.find((e) => e.href === "/billing")?.category).toBe("Finance");
    expect(entries.find((e) => e.href === "/renewals")?.category).toBe("Attendance");
    const trainer = commandEntries({ role: "trainer", demo: false });
    expect(trainer.find((e) => e.href === "/portal")?.category).toBe("Training");
  });
});

describe("related pages (navigation-review.md §4.6)", () => {
  const labels = (page: string, role: AppRole, demo = false) => relatedPages(page, { role, demo }).map((p) => p.label);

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

  it("links the stock pages, each viewer seeing only what they can open", () => {
    expect(labels("/counter", "owner")).toEqual(["Inventory", "Reconciliation"]);
    expect(labels("/counter", "reception")).toEqual(["Inventory"]);
    expect(labels("/admin/reconciliation", "owner")).toEqual(["Counter sales", "Inventory"]);
    // Counter sales, Inventory and Reconciliation are server only.
    expect(labels("/counter", "owner", true)).toEqual([]);
  });

  it("links renewals, door access, privacy requests and people across modules", () => {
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
    expect(labels("/trainers", "manager")).toEqual(["Shifts", "Staff accounts", "Classes"]);
    expect(labels("/shifts", "trainer")).toEqual([]);
    expect(labels("/overview", "owner")).toEqual([]);
  });
});
