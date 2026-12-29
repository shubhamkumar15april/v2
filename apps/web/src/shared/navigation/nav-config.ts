/**
 * The one list of places in Forge (docs/architecture/navigation.md). The primary sidebar, the sub-navigation bars, the
 * command palette, the mobile bar and Settings › Appearance & menu are all built from it by `nav-model.ts`; no other
 * file keeps its own list of destinations.
 *
 * Visibility comes from `canAccessRoute` (route-access.ts), so an entry never carries its own rule. `needs`
 * on a secondary item can only narrow that further (for example a desk-only tab on a page staff may open).
 */
import {
  CheckCircle2,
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
  IdCard,
  Layers,
  LayoutGrid,
  Megaphone,
  MessageSquare,
  Package,
  Palette,
  RefreshCw,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  Video,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { isDemoMode } from "../config/mode";
import type { Permission } from "@/generated/permissions";

/** Members get one short list without group headings, in this order. */
export const FLAT_NAV_ORDER = ["portal", "classes", "workouts", "assessments", "announcements"] as const;

export interface SecondaryItem {
  id: string;
  label: string;
  /** A route, a route with `?tab=`, or an in-page `#anchor`. */
  href: string;
  icon: LucideIcon;
  description?: string;
  /** Narrows the route's own access (never widens it). */
  needs?: Permission;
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
  /** Route prefixes this item owns; the longest match across all items wins. Defaults to `[href]`. */
  owns?: readonly string[];
  serverOnly?: boolean;
  keywords?: string;
  /** Task shortcuts offered in the command palette for a module without a sub-navigation bar. */
  paletteActions?: readonly SecondaryItem[];
  secondary?: SecondaryMenu;
}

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
          needs: "plans.read",
          keywords: "plans prices pricing duration days",
        },
        {
          id: "leads",
          label: "Enquiries",
          href: "/leads",
          icon: Activity,
          description: "People asking to join",
          serverOnly: true,
          keywords: "leads prospects growth pipeline",
        },
        {
          id: "account",
          label: "Member accounts",
          href: "/members?tab=account",
          icon: UserCheck,
          description: "Balances, invoices and history",
          needs: "members.read_all",
          keywords: "member account balance statement ledger",
        },
        {
          id: "issues",
          label: "Issues",
          href: "/members?tab=issues",
          icon: ShieldAlert,
          description: "Dues, door sync and requests",
          needs: "members.read_all",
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
          description: "New member, existing member or enquiry",
          barButton: "primary",
          needs: "members.create",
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
          needs: "leads.manage",
          keywords: "add lead enquiry prospect walk in",
        },
        {
          id: "import",
          label: "Import CSV",
          href: "/members/import",
          icon: Upload,
          description: "Bring members in from a spreadsheet",
          serverOnly: true,
          needs: "members.import_preview",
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
          needs: "classes.manage",
          keywords: "assign trainer coach instructor teacher unassigned member seat",
        },
        {
          id: "bookings",
          label: "Bookings & waitlists",
          href: "/classes?tab=bookings",
          icon: ClipboardList,
          description: "Seats taken, places left and who waits",
          needs: "members.read",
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
          needs: "classes.manage",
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
      title: "Organization",
      kind: "destinations",
      items: [
        {
          id: "roles",
          label: "Roles & assignments",
          href: "/settings/roles",
          icon: ShieldCheck,
          description: "Who has which role, where, and invitations",
          needs: "roles.read",
          keywords: "organization role permission assign owner manager receptionist head invite invitation access",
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

/** Every module's main page. Where each one sits in the sidebar is `SIDEBAR`, below. */
export const PRIMARY_NAV: readonly PrimaryItem[] = [
  {
    id: "overview",
    label: "Gym desk",
    shortLabel: "Desk",
    href: "/overview",
    icon: Home,
    keywords: "home dashboard",
  },
  {
    id: "attendance",
    label: "Attendance",
    shortLabel: "Check-in",
    href: "/attendance",
    icon: UserCheck,
    keywords: "check-in door",
    owns: ["/attendance", "/renewals", "/messages"],
    secondary: ATTENDANCE_MENU,
  },
  {
    id: "members",
    label: "Members",
    href: "/members",
    icon: Users,
    owns: ["/members", "/enroll", "/leads", "/plans"],
    keywords: "membership plans leads",
    secondary: MEMBERS_MENU,
  },
  {
    id: "classes",
    label: "Classes",
    href: "/classes",
    icon: Calendar,
    keywords: "schedule sessions bookings",
    secondary: CLASSES_MENU,
  },
  {
    id: "complaints",
    label: "Complaints",
    href: "/complaints",
    icon: Megaphone,
    serverOnly: true,
    keywords: "feedback member service",
  },
  {
    id: "billing",
    label: "Payments & invoices",
    href: "/billing",
    icon: CreditCard,
    keywords: "billing ledger receipts razorpay upi pay now online",
    paletteActions: [
      {
        id: "collect-payment",
        label: "Collect payment",
        href: "/enroll/payment",
        icon: CreditCard,
        needs: "payments.collect",
        keywords: "pay now dues cash upi card advance",
      },
      {
        id: "pay-now-setup",
        label: "Pay now setup",
        href: "/billing/pay-now",
        icon: CreditCard,
        needs: "providers.read",
      },
    ],
  },
  {
    id: "counter",
    label: "Counter sales",
    href: "/counter",
    icon: CreditCard,
    serverOnly: true,
    keywords: "counter cash desk pos sale shop",
  },
  {
    id: "inventory",
    label: "Inventory",
    href: "/inventory",
    icon: Package,
    serverOnly: true,
    keywords: "stock products",
  },
  { id: "expenses", label: "Expenses", href: "/expenses", icon: TrendingUp, serverOnly: true },
  { id: "trainers", label: "Trainers", href: "/trainers", icon: Dumbbell },
  {
    id: "shifts",
    label: "Shifts",
    href: "/shifts",
    icon: Activity,
    serverOnly: true,
    keywords: "rota roster team",
  },
  {
    id: "announcements",
    label: "Announcements",
    href: "/announcements",
    icon: Megaphone,
    serverOnly: true,
    keywords: "notices",
  },
  {
    id: "assets",
    label: "Equipment",
    href: "/assets",
    icon: Package,
    serverOnly: true,
    keywords: "maintenance assets",
  },
  { id: "portal", label: "Portal", href: "/portal", icon: UserCheck, serverOnly: true },
  {
    id: "workouts",
    label: "Workouts",
    href: "/workouts",
    icon: Dumbbell,
    serverOnly: true,
    keywords: "workout plans",
  },
  {
    id: "assessments",
    label: "Assessments",
    href: "/assessments",
    icon: Activity,
    serverOnly: true,
    keywords: "health measurements",
  },
  { id: "insights", label: "Analytics", href: "/insights", icon: BarChart3 },
  {
    id: "reports",
    label: "Reports & exports",
    href: "/reports",
    icon: FileText,
    serverOnly: true,
    keywords: "reports exports csv accounts accountant accounting day book monthly",
  },
  {
    id: "accounts",
    label: "Staff accounts",
    href: "/accounts",
    icon: Shield,
    serverOnly: true,
    keywords: "staff team logins users roles",
  },
  {
    id: "branches",
    label: "Branches",
    href: "/branches",
    icon: Building2,
    keywords: "locations gyms multi-branch add close reopen compare all branches",
  },
  { id: "audit", label: "Audit log", href: "/audit", icon: Shield, serverOnly: true },
  {
    id: "approvals",
    label: "Approvals",
    href: "/approvals",
    icon: CheckCircle2,
    keywords: "approve second person waiting refund discount void expense request",
  },
  {
    id: "retention",
    label: "Health data & privacy",
    href: "/retention",
    icon: Shield,
    serverOnly: true,
    keywords: "retention privacy gdpr health data legal hold",
  },
  {
    id: "reconciliation",
    label: "Reconciliation",
    href: "/admin/reconciliation",
    icon: Shield,
    serverOnly: true,
    keywords: "ledger checks",
  },
];

/** Pages of one area behind one sidebar entry. They are the tabs under each other's title, in this order. */
export interface SidebarArea {
  id: string;
  label: string;
  icon: LucideIcon;
  /** `PRIMARY_NAV` ids. */
  pages: readonly string[];
}

export interface SidebarGroup {
  label: string;
  /** A page on its own (a `PRIMARY_NAV` id), or an area. */
  entries: readonly (string | SidebarArea)[];
}

/**
 * The sidebar: one entry per area, so a page is either an entry or a tab, never both. An area opens on the first page
 * the viewer may see; someone who may see only one of its pages gets that page under its own name.
 */
export const SIDEBAR: readonly SidebarGroup[] = [
  { label: "Front desk", entries: ["overview", "attendance", "members", "classes"] },
  {
    label: "Operations",
    entries: [
      { id: "finance", label: "Finance", icon: Wallet, pages: ["billing", "expenses", "reconciliation"] },
      { id: "stock", label: "Shop & stock", icon: Package, pages: ["counter", "inventory", "assets"] },
      { id: "team", label: "Team", icon: IdCard, pages: ["trainers", "shifts", "accounts"] },
      { id: "notices", label: "Notices & feedback", icon: Megaphone, pages: ["announcements", "complaints"] },
    ],
  },
  { label: "Training", entries: ["portal", "workouts", "assessments"] },
  {
    label: "Management",
    entries: [
      { id: "insights", label: "Insights", icon: BarChart3, pages: ["insights", "reports", "audit"] },
      { id: "administration", label: "Administration", icon: Shield, pages: ["branches", "approvals", "retention"] },
    ],
  },
];

/**
 * Pages that are steps of one workflow but live in different modules (navigation-review.md §4.6). Each page in a set
 * shows the others it can open as "Related" links beside its title; pages of one sidebar area are its tabs instead
 * (`SIDEBAR`). A page is a route, or a Members tab (`/members?tab=…`) or status filter when that is the page. Health data stays with the member and their trainer (decided
 * 2026-12-22), so Assessments is not linked from the staff pages.
 */
export interface RelatedSet {
  id: string;
  /** What the pages have in common; names the "Related" row for screen readers. */
  label: string;
  pages: readonly string[];
}

export const RELATED_SETS: readonly RelatedSet[] = [
  { id: "renewals", label: "Renewals", pages: ["/renewals", "/members?status=not_active", "/messages"] },
  {
    id: "door",
    label: "Door access",
    pages: ["/attendance", "/attendance/punches", "/attendance/devices", "/members?tab=issues"],
  },
  { id: "privacy", label: "Privacy requests", pages: ["/retention", "/members?tab=issues"] },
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
    needs: "members.read_all",
  },
];

/** Reached from the header gear (the drawer on phones), not the sidebar; owns its routes for active state and Back. */
export const SETTINGS_NAV: PrimaryItem = {
  id: "settings",
  label: "Settings",
  href: "/settings",
  icon: Settings,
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
