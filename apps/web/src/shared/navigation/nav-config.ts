/**
 * The one list of places in Forge (docs/architecture/navigation.md). The primary sidebar, the sub-navigation bars, the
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
  CalendarPlus,
  ClipboardList,
  Cpu,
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
  MessageSquare,
  Package,
  Palette,
  RefreshCw,
  Settings,
  Shield,
  ShieldAlert,
  TrendingUp,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  Video,
  type LucideIcon,
} from "lucide-react";
import { isDemoMode } from "../config/mode";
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
  /** An action that already has a button of its own (top bar or page header), so the bar's Actions menu leaves it out. */
  ownButton?: boolean;
  /** An action shown as a button at the end of the bar, beside the Actions menu: one "primary", the rest "secondary". */
  barButton?: "primary" | "secondary";
  /** Extra words the command palette matches. */
  keywords?: string;
}

export interface SecondarySection {
  title: string;
  /** Destinations are places in the module; actions start a task. Filters live in the page, never here. */
  kind: "destinations" | "actions";
  items: readonly SecondaryItem[];
}

export interface SecondaryMenu {
  /** Names the menu for screen readers ("Members menu"). */
  label: string;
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
  /** Task shortcuts offered in the command palette for a module without a sub-navigation bar. */
  paletteActions?: readonly SecondaryItem[];
  secondary?: SecondaryMenu;
}

const { desk, management, staff } = ROLE_GROUPS;

export const MEMBERS_MENU: SecondaryMenu = {
  label: "Members menu",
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
          description: "All members, active and inactive",
          keywords: "list search profiles inactive lapsed expired frozen no plan win back",
        },
        {
          id: "plans",
          label: "Membership plans",
          href: "/plans",
          icon: FileText,
          description: "Prices, duration and freeze rules",
          roles: desk,
          keywords: "plans prices pricing duration days",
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
          label: "Member accounts",
          href: "/members?tab=account",
          icon: UserCheck,
          description: "Balances, invoices and history",
          roles: desk,
          keywords: "member account balance statement ledger",
        },
        {
          id: "issues",
          label: "Issues",
          href: "/members?tab=issues",
          icon: ShieldAlert,
          description: "Dues, door sync and requests",
          roles: desk,
          keywords: "member needs attention dues door sync requests problems",
        },
      ],
    },
    {
      title: "Quick actions",
      kind: "actions",
      items: [
        {
          id: "add",
          label: "Enroll and pay",
          href: "/members/new",
          icon: UserPlus,
          description: "New member, existing member or lead",
          barButton: "primary",
          roles: desk,
          keywords: "add member new create register join enroll sell plan membership payment pay now razorpay",
        },
        {
          id: "enquiry",
          label: "New enquiry",
          href: "/leads/new",
          icon: Activity,
          description: "Someone asking about the gym",
          serverOnly: true,
          ownButton: true,
          roles: desk,
          keywords: "add lead enquiry prospect walk in",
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

export const CLASSES_MENU: SecondaryMenu = {
  label: "Classes menu",
  sections: [
    {
      title: "Classes",
      kind: "destinations",
      items: [
        {
          id: "schedule",
          label: "Schedule",
          href: "/classes",
          icon: Calendar,
          description: "The calendar by month, week or day, or as a list",
          keywords: "timetable calendar month week day agenda sessions",
        },
        {
          id: "assignments",
          label: "Assignments",
          href: "/classes?tab=assignments",
          icon: UserCheck,
          description: "Who teaches each class, and members to add",
          roles: desk,
          keywords: "assign trainer coach instructor teacher unassigned member seat",
        },
        {
          id: "bookings",
          label: "Bookings & waitlists",
          href: "/classes?tab=bookings",
          icon: ClipboardList,
          description: "Seats taken, places left and who waits",
          roles: staff,
          keywords: "booked capacity full seats waitlist waiting attendance",
        },
        {
          id: "on-demand",
          label: "On-demand classes",
          href: "/classes?tab=on-demand",
          icon: Video,
          description: "Recorded classes to watch any time",
          keywords: "video library recorded online stream",
        },
      ],
    },
    {
      title: "Quick actions",
      kind: "actions",
      items: [
        {
          id: "new-class",
          label: "Schedule class",
          href: "/classes/new",
          icon: CalendarPlus,
          description: "Studio, hybrid or online session",
          ownButton: true,
          roles: desk,
          keywords: "new class create add session",
        },
      ],
    },
  ],
};

export const ATTENDANCE_MENU: SecondaryMenu = {
  label: "Attendance menu",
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
    {
      title: "Follow-up",
      kind: "destinations",
      items: [
        {
          id: "renewals",
          label: "Renewals",
          href: "/renewals",
          icon: RefreshCw,
          description: "Plans that ended or end soon",
          keywords: "expiring expired follow-up reminders",
        },
        {
          id: "messages",
          label: "Messages",
          href: "/messages",
          icon: MessageSquare,
          description: "Reminders waiting and sent",
          keywords: "sms whatsapp email reminders queue gateway relay integration",
        },
      ],
    },
    {
      title: "Door access",
      kind: "destinations",
      items: [
        {
          id: "punches",
          label: "Door punches",
          href: "/attendance/punches",
          icon: Fingerprint,
          description: "Fetch and review terminal entries",
          serverOnly: true,
          keywords: "biometric punch review fingerprint face terminal",
        },
        {
          id: "devices",
          label: "Biometric devices",
          href: "/attendance/devices",
          icon: Cpu,
          description: "Terminals, gateway & linked members",
          serverOnly: true,
          keywords: "biometric device terminal timewatch idms gateway fingerprint face",
        },
      ],
    },
  ],
};

export const SETTINGS_MENU: SecondaryMenu = {
  label: "Settings menu",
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
          description: "Time zone, currency, UPI & gym rules",
          keywords: "timezone time zone currency upi address freeze grace renewal booking policy rules",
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
          description: "Switch between your branches",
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
          label: "Gym desk & alerts",
          href: "/settings/desk",
          icon: LayoutGrid,
          description: "What the Gym desk shows, and your alerts",
          keywords: "layout dashboard widgets kpi quick actions alerts notifications bell",
        },
        {
          id: "appearance",
          label: "Appearance & menu",
          href: "/settings/appearance",
          icon: Palette,
          description: "Light or dark, colours & the menu",
          keywords: "theme colour color dark light sidebar pins menu",
        },
        {
          id: "account",
          label: "Account & security",
          href: "/settings/account",
          icon: UserCheck,
          description: "Password, two-step sign-in & signed-in devices",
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
    owns: ["/attendance", "/renewals", "/messages"],
    secondary: ATTENDANCE_MENU,
  },
  {
    id: "members",
    label: "Members",
    href: "/members",
    icon: Users,
    group: "Operations",
    owns: ["/members", "/enroll", "/leads", "/plans"],
    keywords: "membership plans leads",
    secondary: MEMBERS_MENU,
  },
  {
    id: "classes",
    label: "Classes",
    href: "/classes",
    icon: Calendar,
    group: "Operations",
    keywords: "schedule sessions bookings",
    secondary: CLASSES_MENU,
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
    keywords: "billing ledger receipts razorpay upi pay now online",
    paletteActions: [
      {
        id: "collect-payment",
        label: "Collect payment",
        href: "/enroll/payment",
        icon: CreditCard,
        roles: desk,
        keywords: "pay now dues cash upi card advance",
      },
      { id: "pay-now-setup", label: "Pay now setup", href: "/billing/pay-now", icon: CreditCard, roles: management },
    ],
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
    keywords: "reports exports csv accounts accountant accounting day book monthly",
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
  {
    id: "branches",
    label: "Branches",
    href: "/branches",
    icon: Building2,
    group: "Administration",
    keywords: "locations gyms multi-branch add close reopen compare all branches",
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
 * shows the others it can open: as tabs under its title (`tabs`), or as "Related" links beside it. A page is a route, or a Members tab
 * (`/members?tab=…`) or status filter when that is the page. Health data stays with the member and their trainer (decided
 * 2026-12-22), so Assessments is not linked from the staff pages.
 */
export interface RelatedSet {
  id: string;
  /** What the pages have in common; names the "Related" row for screen readers. */
  label: string;
  pages: readonly string[];
  /** The second-level menu of pages whose module has none of its own. */
  tabs?: true;
}

export const RELATED_SETS: readonly RelatedSet[] = [
  { id: "money", label: "Money", pages: ["/billing", "/expenses"], tabs: true },
  { id: "stock", label: "Stock", pages: ["/counter", "/inventory", "/admin/reconciliation"], tabs: true },
  { id: "renewals", label: "Renewals", pages: ["/renewals", "/members?status=not_active", "/messages"] },
  {
    id: "door",
    label: "Door access",
    pages: ["/attendance", "/attendance/punches", "/attendance/devices", "/members?tab=issues"],
  },
  { id: "privacy", label: "Privacy requests", pages: ["/retention", "/members?tab=issues"] },
  { id: "people", label: "People", pages: ["/trainers", "/shifts", "/accounts"], tabs: true },
  { id: "insights", label: "Insights", pages: ["/insights", "/reports"], tabs: true },
  { id: "class-team", label: "Class team", pages: ["/classes", "/trainers"] },
];

/**
 * The header's main button: a new enquiry. Demo has no enquiries, so there it is Enroll and pay, and the Members bar
 * leaves that one out.
 */
export const headerAction = () =>
  isDemoMode() ? { label: "Enroll and pay", href: "/members/new" } : { label: "New enquiry", href: "/leads/new" };

/**
 * Views a related page can name that are not menu entries of their own: inactive members are a status in the Members
 * directory's filter.
 */
export const RELATED_VIEWS: readonly SecondaryItem[] = [
  {
    id: "inactive",
    label: "Inactive members",
    href: "/members?status=not_active",
    icon: Users,
    description: "Expired, frozen or no plan",
    roles: desk,
  },
];

/** Reached from the header gear (the drawer on phones), not the sidebar; owns its routes for active state and Back. */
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
