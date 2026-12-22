/**
 * The one list of places in Forge (docs/architecture/navigation.md). The primary sidebar, the secondary sidebars, the
 * command palette, the mobile bar and Settings › Appearance & menu are all built from it by `nav-model.ts`; no other
 * file keeps its own list of destinations.
 *
 * Visibility comes from `canAccessRoute` (route-access.ts), so an entry never carries its own role list. `roles`
 * on a secondary item can only narrow that further (for example a desk-only tab on a page staff may open).
 */
import {
  Activity,
  BarChart3,
  Building2,
  Calendar,
  ClipboardList,
  CreditCard,
  Dumbbell,
  FileText,
  Fingerprint,
  Gauge,
  Home,
  Layers,
  LayoutGrid,
  MapPin,
  Megaphone,
  Package,
  Palette,
  Plug,
  RefreshCw,
  Settings,
  Shield,
  ShieldAlert,
  TrendingUp,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  UserX,
  type LucideIcon,
} from "lucide-react";
import type { AppRole } from "../auth/route-access";
import { ROLE_GROUPS } from "../auth/route-access";

/**
 * Group keys, in sidebar order. They are also keys of saved preferences (`nav.collapsedGroups`, role presets), so a
 * key never changes: rename a group through `NAV_GROUP_LABELS` instead.
 */
export const NAV_GROUPS = [
  "Operations",
  "Revenue",
  "Training & Floor",
  "Training",
  "Insights",
  "Administration",
] as const;
export type NavGroupName = (typeof NAV_GROUPS)[number];

/** What people read for each group (docs/architecture/navigation-review.md §5). */
export const NAV_GROUP_LABELS: Readonly<Record<NavGroupName, string>> = {
  Operations: "Front desk",
  Revenue: "Finance",
  "Training & Floor": "Team & floor",
  Training: "Training",
  Insights: "Insights",
  Administration: "Administration",
};

/** Roles whose sidebar is one short list without group headings, in this order. */
export const FLAT_NAV_ROLES: ReadonlySet<AppRole> = new Set(["member"]);
export const FLAT_NAV_ORDER = ["portal", "classes", "workouts", "assessments", "announcements"] as const;

/** Groups that start open and can't be folded. */
export const FIXED_NAV_GROUPS: ReadonlySet<NavGroupName> = new Set(["Operations"]);

export interface SecondaryItem {
  id: string;
  label: string;
  /** A route, a route with `?tab=`, or an in-page `#anchor`. */
  href: string;
  icon: LucideIcon;
  description?: string;
  /** Narrows the route's own access (never widens it). */
  roles?: readonly AppRole[];
  /** Hidden in Demo Mode, where the screen needs the server. */
  serverOnly?: boolean;
  /** Extra words the filter boxes and the command palette match. */
  keywords?: string;
}

export interface SecondarySection {
  title: string;
  /** Destinations are places in the module; actions start a task. Filters live in the page, never here. */
  kind: "destinations" | "actions";
  items: readonly SecondaryItem[];
}

export interface SecondaryMenu {
  /** Names the menu for screen readers and the collapse button ("Members menu"). */
  label: string;
  /** Key for the remembered collapse state. */
  key: string;
  sections: readonly SecondarySection[];
}

export interface PrimaryItem {
  id: string;
  label: string;
  /** Mobile bottom bar label, when shorter than `label`. */
  shortLabel?: string;
  href: string;
  icon: LucideIcon;
  group: NavGroupName;
  /** Route prefixes this item owns; the longest match across all items wins. Defaults to `[href]`. */
  owns?: readonly string[];
  serverOnly?: boolean;
  keywords?: string;
  /** Task shortcuts offered in the command palette for a module without a secondary sidebar. */
  paletteActions?: readonly SecondaryItem[];
  secondary?: SecondaryMenu;
}

const { desk, management } = ROLE_GROUPS;

export const MEMBERS_MENU: SecondaryMenu = {
  label: "Members menu",
  key: "members",
  sections: [
    {
      title: "Members",
      kind: "destinations",
      items: [
        {
          id: "directory",
          label: "Directory",
          href: "/members",
          icon: Users,
          description: "Search and filter members",
          keywords: "list search profiles",
        },
        {
          id: "inactive",
          label: "Inactive members",
          href: "/members/inactive",
          icon: UserX,
          description: "Expired, frozen or no plan",
          keywords: "lapsed expired frozen win back",
        },
        {
          id: "leads",
          label: "Leads",
          href: "/leads",
          icon: Activity,
          description: "Enquiry pipeline",
          serverOnly: true,
          keywords: "enquiries prospects growth pipeline",
        },
        {
          id: "account",
          label: "Member balance",
          href: "/members?tab=account",
          icon: UserCheck,
          description: "Balances, invoices and history",
          roles: desk,
          keywords: "member account balance statement ledger",
        },
        {
          id: "issues",
          label: "Needs attention",
          href: "/members?tab=issues",
          icon: ShieldAlert,
          description: "Dues, door sync and requests",
          roles: desk,
          keywords: "member issues dues door sync requests problems",
        },
      ],
    },
    {
      title: "Quick actions",
      kind: "actions",
      items: [
        {
          id: "add",
          label: "Add member",
          href: "/members/new",
          icon: UserPlus,
          description: "Details, plan, payment and review",
          roles: desk,
          keywords: "new create register join enroll sell plan membership",
        },
        {
          id: "import",
          label: "Import CSV",
          href: "/members/import",
          icon: Upload,
          description: "Bring members in from a spreadsheet",
          serverOnly: true,
          roles: management,
          keywords: "import members csv upload spreadsheet",
        },
      ],
    },
  ],
};

export const ATTENDANCE_MENU: SecondaryMenu = {
  label: "Attendance menu",
  key: "attendance",
  sections: [
    {
      title: "On this page",
      kind: "destinations",
      items: [
        {
          id: "occupancy",
          label: "Occupancy",
          href: "#occupancy",
          icon: Gauge,
          description: "Who is in the gym now",
          serverOnly: true,
        },
        { id: "check-in", label: "Check-in", href: "#check-in", icon: Fingerprint, description: "Look up and admit" },
        {
          id: "activity-log",
          label: "Activity log",
          href: "#activity-log",
          icon: ClipboardList,
          description: "Today's check-in ledger",
        },
      ],
    },
  ],
};

export const SETTINGS_MENU: SecondaryMenu = {
  label: "Settings menu",
  key: "settings",
  sections: [
    {
      title: "Overview",
      kind: "destinations",
      items: [
        {
          id: "hub",
          label: "All settings",
          href: "/settings",
          icon: Layers,
          description: "Every settings area",
          keywords: "all settings",
        },
      ],
    },
    {
      title: "This branch",
      kind: "destinations",
      items: [
        {
          id: "branch",
          label: "Branch & policies",
          href: "/settings/branch",
          icon: Building2,
          description: "Timezone, currency & gym rules",
          keywords: "timezone currency freeze grace renewal booking policy",
        },
        {
          id: "integrations",
          label: "Integrations",
          href: "/settings/integrations",
          icon: Plug,
          description: "Payments, SMS, biometrics & accounting",
          keywords: "payments sms whatsapp email biometric devices accounting",
        },
      ],
    },
    {
      title: "All branches",
      kind: "destinations",
      items: [
        {
          id: "locations",
          label: "Branches",
          href: "/settings/locations",
          icon: MapPin,
          description: "Switch or add gym branches",
          keywords: "locations branches multi-branch switch",
        },
      ],
    },
    {
      title: "Personal",
      kind: "destinations",
      items: [
        {
          id: "desk",
          label: "Gym desk layout",
          href: "/settings/desk",
          icon: LayoutGrid,
          description: "KPIs, dashboard blocks & shortcuts",
          keywords: "dashboard widgets kpi quick actions",
        },
        {
          id: "appearance",
          label: "Appearance & menu",
          href: "/settings/appearance",
          icon: Palette,
          description: "Light/dark glass, palette & sidebar pins",
          keywords: "theme colour color dark light sidebar pins menu",
        },
        {
          id: "account",
          label: "Account & security",
          href: "/settings/account",
          icon: UserCheck,
          description: "Password, TOTP MFA & active sessions",
          serverOnly: true,
          keywords: "password mfa totp sessions sign out",
        },
      ],
    },
  ],
};

export const PRIMARY_NAV: readonly PrimaryItem[] = [
  // Front desk: the desk's daily loop, most repeated first
  {
    id: "overview",
    label: "Gym desk",
    shortLabel: "Desk",
    href: "/overview",
    icon: Home,
    group: "Operations",
    keywords: "home dashboard",
  },
  {
    id: "attendance",
    label: "Attendance",
    shortLabel: "Check-in",
    href: "/attendance",
    icon: UserCheck,
    group: "Operations",
    keywords: "check-in door",
    secondary: ATTENDANCE_MENU,
  },
  {
    id: "members",
    label: "Members",
    href: "/members",
    icon: Users,
    group: "Operations",
    owns: ["/members", "/enroll", "/leads"],
    secondary: MEMBERS_MENU,
  },
  {
    id: "renewals",
    label: "Renewals",
    href: "/renewals",
    icon: RefreshCw,
    group: "Operations",
    keywords: "expiring expired follow-up",
  },
  {
    id: "classes",
    label: "Classes",
    href: "/classes",
    icon: Calendar,
    group: "Operations",
    keywords: "schedule sessions bookings",
    paletteActions: [{ id: "new-class", label: "New class", href: "/classes/new", icon: Calendar, roles: desk }],
  },
  {
    id: "complaints",
    label: "Complaints",
    href: "/complaints",
    icon: Megaphone,
    group: "Operations",
    serverOnly: true,
    keywords: "feedback member service",
  },
  // Finance
  {
    id: "billing",
    label: "Payments & invoices",
    href: "/billing",
    icon: CreditCard,
    group: "Revenue",
    keywords: "billing ledger receipts",
  },
  {
    id: "counter",
    label: "Counter sales",
    href: "/counter",
    icon: CreditCard,
    group: "Revenue",
    serverOnly: true,
    keywords: "counter cash desk pos sale shop",
  },
  {
    id: "inventory",
    label: "Inventory",
    href: "/inventory",
    icon: Package,
    group: "Revenue",
    serverOnly: true,
    keywords: "stock products",
  },
  {
    id: "plans",
    label: "Membership plans",
    href: "/plans",
    icon: FileText,
    group: "Revenue",
    keywords: "plans prices pricing",
  },
  { id: "expenses", label: "Expenses", href: "/expenses", icon: TrendingUp, group: "Revenue", serverOnly: true },
  // Team & floor
  { id: "trainers", label: "Trainers", href: "/trainers", icon: Dumbbell, group: "Training & Floor" },
  {
    id: "shifts",
    label: "Shifts",
    href: "/shifts",
    icon: Activity,
    group: "Training & Floor",
    serverOnly: true,
    keywords: "rota roster team",
  },
  {
    id: "announcements",
    label: "Announcements",
    href: "/announcements",
    icon: Megaphone,
    group: "Training & Floor",
    serverOnly: true,
    keywords: "notices",
  },
  {
    id: "assets",
    label: "Equipment",
    href: "/assets",
    icon: Package,
    group: "Training & Floor",
    serverOnly: true,
    keywords: "maintenance assets",
  },
  // Training: the self-service set (trainers and members)
  { id: "portal", label: "Portal", href: "/portal", icon: UserCheck, group: "Training", serverOnly: true },
  {
    id: "workouts",
    label: "Workouts",
    href: "/workouts",
    icon: Dumbbell,
    group: "Training",
    serverOnly: true,
    keywords: "workout plans",
  },
  {
    id: "assessments",
    label: "Assessments",
    href: "/assessments",
    icon: Activity,
    group: "Training",
    serverOnly: true,
    keywords: "health measurements",
  },
  // Insights
  { id: "insights", label: "Analytics", href: "/insights", icon: BarChart3, group: "Insights" },
  {
    id: "reports",
    label: "Reports & exports",
    href: "/reports",
    icon: FileText,
    group: "Insights",
    serverOnly: true,
    keywords: "reports exports csv",
  },
  // Administration: who can sign in, what happened, privacy and money checks
  {
    id: "accounts",
    label: "Staff accounts",
    href: "/accounts",
    icon: Shield,
    group: "Administration",
    serverOnly: true,
    keywords: "staff team logins users roles",
  },
  { id: "audit", label: "Audit log", href: "/audit", icon: Shield, group: "Administration", serverOnly: true },
  {
    id: "retention",
    label: "Health data & privacy",
    href: "/retention",
    icon: Shield,
    group: "Administration",
    serverOnly: true,
    keywords: "retention privacy gdpr health data legal hold",
  },
  {
    id: "reconciliation",
    label: "Reconciliation",
    href: "/admin/reconciliation",
    icon: Shield,
    group: "Administration",
    serverOnly: true,
    keywords: "ledger checks",
  },
];

/**
 * Pages that are steps of one workflow but live in different modules (navigation-review.md §4.6). Each page in a set
 * shows the others it can open as "Related" links under its title. A page is a route, or a Members tab
 * (`/members?tab=…`) when that tab is the page. Health data stays with the member and their trainer (decided
 * 2026-12-22), so Assessments is not linked from the staff pages.
 */
export interface RelatedSet {
  id: string;
  /** What the pages have in common; names the "Related" row for screen readers. */
  label: string;
  pages: readonly string[];
}

export const RELATED_SETS: readonly RelatedSet[] = [
  { id: "stock", label: "Stock", pages: ["/counter", "/inventory", "/admin/reconciliation"] },
  { id: "renewals", label: "Renewals", pages: ["/renewals", "/members/inactive"] },
  { id: "door", label: "Door access", pages: ["/attendance", "/settings/integrations", "/members?tab=issues"] },
  { id: "privacy", label: "Privacy requests", pages: ["/retention", "/members?tab=issues"] },
  { id: "people", label: "People", pages: ["/trainers", "/shifts", "/accounts"] },
];

/** Reached from the header gear and the account menu, not the sidebar; owns its routes for active state and Back. */
export const SETTINGS_NAV: PrimaryItem = {
  id: "settings",
  label: "Settings",
  href: "/settings",
  icon: Settings,
  group: "Administration",
  owns: ["/settings", "/my-account"],
  secondary: SETTINGS_MENU,
};

/** Mobile bottom bar, by audience; entries the role can't open are dropped. */
export const MOBILE_SHORTCUTS = {
  staff: ["overview", "members", "attendance", "classes"],
  selfService: ["portal", "workouts", "assessments", "classes"],
} as const;

/** Items that can't be hidden from the sidebar (each audience's home). */
export const LOCKED_NAV_HREFS: ReadonlySet<string> = new Set(["/overview", "/portal"]);
