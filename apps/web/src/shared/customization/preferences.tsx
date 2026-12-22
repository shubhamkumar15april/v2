"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useSession } from "../auth/session-context";
import { isDemoMode } from "../config/mode";
import { useTheme } from "../theme/theme-context";
import {
  accentColors,
  createDefaultThemeAppearance,
  normalizeThemeAppearance,
  themeColorProperty,
  type ResolvedForgeTheme,
  type ThemeAppearanceByMode,
  type ThemeColor,
  type ThemeColors,
} from "../theme/appearance";
import type { AlertKind } from "../api/alerts";

export type AccentPreset = "violet" | "emerald" | "sky" | "amber" | "rose";

export type DashboardSectionId =
  | "kpis"
  | "frontDesk"
  | "revenueAndAttention"
  | "scheduleAndAttendance"
  | "quickActions"
  | "activity"
  | "forecastAndInsights";

export type DashboardKpiId = "activeMembers" | "attendance" | "revenue" | "outstanding";

export type RolePresetId = "default" | "front_desk" | "owner_executive" | "trainer_floor";

export type SectionViewKey =
  | "members"
  | "attendance"
  | "classes"
  | "billing"
  | "plans"
  | "renewals"
  | "leads"
  | "trainers"
  | "audit"
  | "expenses"
  | "accounts"
  | "insights"
  | "reports"
  | "inventory"
  | "assets"
  | "announcements"
  | "workouts"
  | "assessments";

export interface SectionViewPreference {
  hiddenColumns: string[];
  density: "comfortable" | "compact";
  pageSize: 20 | 30 | 50;
  defaultFilter: string;
}

export interface WorkspacePreferences {
  version: 1;
  accentPreset: AccentPreset;
  theme: ThemeAppearanceByMode;
  brandTagline: string;
  nav: {
    hiddenHrefs: string[];
    pinnedHrefs: string[];
    collapsedGroups: Record<string, boolean>;
    sidebarCollapsed?: boolean;
    /** Secondary sidebars folded to icons, by menu key (`SecondaryMenu.key`). */
    collapsedRails?: Record<string, boolean>;
  };
  dashboard: {
    sectionOrder: DashboardSectionId[];
    hiddenSections: DashboardSectionId[];
    hiddenKpis: DashboardKpiId[];
    quickActionHrefs: string[];
  };
  views: Record<SectionViewKey, SectionViewPreference>;
  /** Owner/Manager alert kinds shown in the bell and on the dashboard (personal; all on by default). */
  alerts: Record<AlertKind, boolean>;
}

export const DEFAULT_ALERT_PREFERENCES: Record<AlertKind, boolean> = {
  planExpiries: true,
  dues: true,
  inactiveMembers: true,
  failedPayments: true,
};

export const ALL_DASHBOARD_KPIS: { id: DashboardKpiId; label: string }[] = [
  { id: "activeMembers", label: "Active members" },
  { id: "attendance", label: "Attendance today" },
  { id: "revenue", label: "Revenue (month)" },
  { id: "outstanding", label: "Outstanding dues" },
];

export const ALL_DASHBOARD_SECTIONS: { id: DashboardSectionId; label: string; description: string }[] = [
  {
    id: "kpis",
    label: "Key business metrics (KPIs)",
    description: "Active members, attendance, revenue, and open dues cards",
  },
  {
    id: "frontDesk",
    label: "Front-desk check-in & instructions",
    description: "Live reception member check-in box, instructions, and launch checklist",
  },
  {
    id: "revenueAndAttention",
    label: "Check-in trend & attention center",
    description: "Daily check-ins and follow-up/maintenance alerts",
  },
  {
    id: "scheduleAndAttendance",
    label: "Today's schedule & attendance trend",
    description: "Upcoming group sessions and weekly Mon-Sun comparison",
  },
  { id: "quickActions", label: "Quick actions strip", description: "One-click workflow shortcut bar" },
  { id: "activity", label: "Live activity feed", description: "Recent gym check-ins, payments, and audit events" },
  {
    id: "forecastAndInsights",
    label: "Growth forecast & insights",
    description: "30-day renewal outlook and operational signals",
  },
];

export const ALL_QUICK_ACTIONS: { label: string; href: string }[] = [
  { label: "Add member", href: "/members/new" },
  { label: "Check in", href: "/attendance" },
  { label: "Billing", href: "/billing" },
  { label: "Plans", href: "/plans" },
  { label: "New class", href: "/classes/new" },
  { label: "Trainers", href: "/trainers" },
  { label: "Renewals", href: "/renewals" },
  { label: "Add lead", href: "/leads" },
  { label: "Staff", href: "/accounts" },
  { label: "Import CSV", href: "/members/import" },
  { label: "Reports", href: "/reports" },
];

export const DEFAULT_QUICK_ACTION_HREFS = [
  "/members/new",
  "/attendance",
  "/billing",
  "/classes/new",
  "/trainers",
  "/leads",
  "/members/import",
];

export function createDefaultPreferences(): WorkspacePreferences {
  return {
    version: 1,
    accentPreset: "violet",
    theme: createDefaultThemeAppearance(),
    brandTagline: "BUSINESS, IN MOTION",
    nav: {
      hiddenHrefs: [],
      pinnedHrefs: [],
      collapsedGroups: {
        "Training & Floor": true,
        Administration: true,
      },
      sidebarCollapsed: false,
    },
    dashboard: {
      sectionOrder: [
        "kpis",
        "frontDesk",
        "revenueAndAttention",
        "scheduleAndAttendance",
        "quickActions",
        "activity",
        "forecastAndInsights",
      ],
      hiddenSections: [],
      hiddenKpis: [],
      quickActionHrefs: [...DEFAULT_QUICK_ACTION_HREFS],
    },
    views: {
      members: { hiddenColumns: [], density: "comfortable", pageSize: 50, defaultFilter: "all" },
      attendance: { hiddenColumns: [], density: "comfortable", pageSize: 30, defaultFilter: "all" },
      classes: { hiddenColumns: [], density: "comfortable", pageSize: 50, defaultFilter: "week" },
      billing: { hiddenColumns: [], density: "comfortable", pageSize: 50, defaultFilter: "outstanding" },
      plans: { hiddenColumns: [], density: "comfortable", pageSize: 30, defaultFilter: "all" },
      renewals: { hiddenColumns: [], density: "comfortable", pageSize: 30, defaultFilter: "14" },
      leads: { hiddenColumns: [], density: "comfortable", pageSize: 30, defaultFilter: "all" },
      trainers: { hiddenColumns: [], density: "comfortable", pageSize: 30, defaultFilter: "all" },
      audit: { hiddenColumns: [], density: "comfortable", pageSize: 30, defaultFilter: "all" },
      expenses: { hiddenColumns: [], density: "comfortable", pageSize: 30, defaultFilter: "all" },
      accounts: { hiddenColumns: [], density: "comfortable", pageSize: 30, defaultFilter: "branch" },
      insights: { hiddenColumns: [], density: "comfortable", pageSize: 30, defaultFilter: "30d" },
      reports: { hiddenColumns: [], density: "comfortable", pageSize: 50, defaultFilter: "cash_summary" },
      inventory: { hiddenColumns: [], density: "comfortable", pageSize: 30, defaultFilter: "all" },
      assets: { hiddenColumns: [], density: "comfortable", pageSize: 30, defaultFilter: "all" },
      announcements: { hiddenColumns: [], density: "comfortable", pageSize: 20, defaultFilter: "all" },
      workouts: { hiddenColumns: [], density: "comfortable", pageSize: 20, defaultFilter: "all" },
      assessments: { hiddenColumns: [], density: "comfortable", pageSize: 20, defaultFilter: "all" },
    },
    alerts: { ...DEFAULT_ALERT_PREFERENCES },
  };
}

export const ROLE_PRESETS: Record<
  RolePresetId,
  {
    label: string;
    description: string;
    apply: (current: WorkspacePreferences) => WorkspacePreferences;
  }
> = {
  default: {
    label: "Standard gym desk",
    description: "Balanced layout for daily gym operations, KPIs, alerts, and full navigation.",
    apply: (current) => ({
      ...createDefaultPreferences(),
      accentPreset: current.accentPreset,
      theme: current.theme,
      brandTagline: current.brandTagline,
      alerts: current.alerts ?? { ...DEFAULT_ALERT_PREFERENCES },
    }),
  },
  front_desk: {
    label: "Front desk & reception",
    description: "Check-in bar, schedule, quick actions, and lead/renewal focus with admin links tucked away.",
    apply: (current) => {
      const base = createDefaultPreferences();
      return {
        ...base,
        accentPreset: current.accentPreset,
        theme: current.theme,
        brandTagline: current.brandTagline,
        alerts: current.alerts ?? { ...DEFAULT_ALERT_PREFERENCES },
        nav: {
          ...base.nav,
          hiddenHrefs: ["/accounts", "/audit", "/expenses"],
          collapsedGroups: {
            Operations: false,
            Revenue: false,
            Insights: true,
            "Training & Floor": true,
            Administration: true,
          },
        },
        dashboard: {
          sectionOrder: [
            "frontDesk",
            "quickActions",
            "scheduleAndAttendance",
            "kpis",
            "activity",
            "revenueAndAttention",
            "forecastAndInsights",
          ],
          hiddenSections: ["forecastAndInsights"],
          hiddenKpis: ["revenue"],
          quickActionHrefs: ["/members/new", "/attendance", "/billing", "/leads", "/renewals"],
        },
      };
    },
  },
  owner_executive: {
    label: "Owner & executive",
    description: "Full KPI visibility, revenue metrics, attention center, growth forecast, and reports upfront.",
    apply: (current) => {
      const base = createDefaultPreferences();
      return {
        ...base,
        accentPreset: current.accentPreset,
        theme: current.theme,
        brandTagline: current.brandTagline,
        alerts: current.alerts ?? { ...DEFAULT_ALERT_PREFERENCES },
        nav: {
          ...base.nav,
          hiddenHrefs: [],
          collapsedGroups: {
            Operations: false,
            Revenue: false,
            Insights: false,
            "Training & Floor": true,
            Administration: false,
          },
        },
        dashboard: {
          sectionOrder: [
            "kpis",
            "revenueAndAttention",
            "forecastAndInsights",
            "scheduleAndAttendance",
            "activity",
            "frontDesk",
            "quickActions",
          ],
          hiddenSections: [],
          hiddenKpis: [],
          quickActionHrefs: ["/billing", "/reports", "/plans", "/leads", "/accounts", "/members/new"],
        },
      };
    },
  },
  trainer_floor: {
    label: "Trainer & floor coach",
    description: "Schedule, attendance trend, member check-in, workouts, and body assessments highlighted.",
    apply: (current) => {
      const base = createDefaultPreferences();
      return {
        ...base,
        accentPreset: current.accentPreset,
        theme: current.theme,
        brandTagline: current.brandTagline,
        alerts: current.alerts ?? { ...DEFAULT_ALERT_PREFERENCES },
        nav: {
          ...base.nav,
          hiddenHrefs: ["/billing", "/expenses", "/accounts", "/audit"],
          collapsedGroups: {
            Operations: false,
            Revenue: true,
            Insights: true,
            "Training & Floor": false,
            Administration: true,
          },
        },
        dashboard: {
          sectionOrder: [
            "scheduleAndAttendance",
            "frontDesk",
            "activity",
            "quickActions",
            "kpis",
            "revenueAndAttention",
            "forecastAndInsights",
          ],
          hiddenSections: ["revenueAndAttention", "forecastAndInsights"],
          hiddenKpis: ["revenue", "outstanding"],
          quickActionHrefs: ["/attendance", "/classes/new", "/trainers", "/members/new"],
        },
      };
    },
  },
};

export const ACCENT_PRESET_TOKENS: Record<
  AccentPreset,
  {
    label: string;
    swatch: string;
    dark: ThemeColors;
    light: ThemeColors;
  }
> = {
  violet: {
    label: "Lavender Violet (Default)",
    swatch: "#8B7FE8",
    dark: {},
    light: {},
  },
  emerald: {
    label: "Performance Emerald",
    swatch: "#10B981",
    dark: {
      accent: "#6EE7B7",
      "accent-ink": "#06281E",
      "accent-hover": "#A7F3D0",
      "accent-tint": "#10B981",
      "accent-text": "#6EE7B7",
    },
    light: {
      accent: "#047857",
      "accent-ink": "#FFFFFF",
      "accent-hover": "#065F46",
      "accent-tint": "#047857",
      "accent-text": "#065F46",
    },
  },
  sky: {
    label: "Electric Sky",
    swatch: "#0EA5E9",
    dark: {
      accent: "#7DD3FC",
      "accent-ink": "#082032",
      "accent-hover": "#BAE6FD",
      "accent-tint": "#38BDF8",
      "accent-text": "#7DD3FC",
    },
    light: {
      accent: "#0369A1",
      "accent-ink": "#FFFFFF",
      "accent-hover": "#075985",
      "accent-tint": "#0369A1",
      "accent-text": "#0369A1",
    },
  },
  amber: {
    label: "Iron Amber",
    swatch: "#F59E0B",
    dark: {
      accent: "#FCD34D",
      "accent-ink": "#271603",
      "accent-hover": "#FDE68A",
      "accent-tint": "#F59E0B",
      "accent-text": "#FCD34D",
    },
    light: {
      accent: "#B45309",
      "accent-ink": "#FFFFFF",
      "accent-hover": "#92400E",
      "accent-tint": "#B45309",
      "accent-text": "#92400E",
    },
  },
  rose: {
    label: "Pulse Crimson",
    swatch: "#F43F5E",
    dark: {
      accent: "#FDA4AF",
      "accent-ink": "#2C0B14",
      "accent-hover": "#FECDD3",
      "accent-tint": "#F43F5E",
      "accent-text": "#FDA4AF",
    },
    light: {
      accent: "#BE123C",
      "accent-ink": "#FFFFFF",
      "accent-hover": "#9F1239",
      "accent-tint": "#BE123C",
      "accent-text": "#BE123C",
    },
  },
};

export function resolveThemeOverrides(
  preset: AccentPreset,
  mode: ResolvedForgeTheme,
  custom: ThemeColors,
): ThemeColors {
  const base = ACCENT_PRESET_TOKENS[preset][mode];
  const chart = custom.accent ?? base.accent;
  return { ...base, ...accentColors(custom), ...(chart ? { chart } : {}), ...custom };
}

const VALID_SECTION_IDS = new Set<DashboardSectionId>(ALL_DASHBOARD_SECTIONS.map((s) => s.id));
const VALID_KPI_IDS = new Set<DashboardKpiId>(ALL_DASHBOARD_KPIS.map((k) => k.id));

function normalizeFlags(raw: unknown, base: Record<string, boolean> | undefined): Record<string, boolean> {
  const flags: Record<string, boolean> = { ...(base ?? {}) };
  if (raw && typeof raw === "object") {
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof value === "boolean") flags[key] = value;
    }
  }
  return flags;
}

export function normalizePreferences(raw: unknown, fallbackBase?: WorkspacePreferences): WorkspacePreferences {
  const base = fallbackBase ?? createDefaultPreferences();
  if (!raw || typeof raw !== "object") return base;
  const obj = raw as Partial<WorkspacePreferences>;

  const rawAccent = obj.accentPreset;
  const accentPreset: AccentPreset =
    typeof rawAccent === "string" && Object.hasOwn(ACCENT_PRESET_TOKENS, rawAccent) ? rawAccent : base.accentPreset;

  const brandTagline = typeof obj.brandTagline === "string" ? obj.brandTagline.slice(0, 48) : base.brandTagline;

  const rawNav = obj.nav && typeof obj.nav === "object" ? obj.nav : undefined;
  const navHidden = Array.isArray(rawNav?.hiddenHrefs)
    ? rawNav.hiddenHrefs.filter((h): h is string => typeof h === "string" && h !== "/overview" && h !== "/settings")
    : base.nav.hiddenHrefs;
  const navPinned = Array.isArray(rawNav?.pinnedHrefs)
    ? rawNav.pinnedHrefs.filter((h): h is string => typeof h === "string")
    : base.nav.pinnedHrefs;
  const navCollapsed =
    rawNav?.collapsedGroups && typeof rawNav.collapsedGroups === "object"
      ? { ...base.nav.collapsedGroups, ...rawNav.collapsedGroups }
      : base.nav.collapsedGroups;

  const rawDash = obj.dashboard && typeof obj.dashboard === "object" ? obj.dashboard : undefined;
  const providedOrder = Array.isArray(rawDash?.sectionOrder)
    ? rawDash.sectionOrder.filter((id): id is DashboardSectionId => VALID_SECTION_IDS.has(id as DashboardSectionId))
    : [];
  const mergedOrder: DashboardSectionId[] = [
    ...providedOrder,
    ...base.dashboard.sectionOrder.filter((id) => !providedOrder.includes(id)),
  ];
  const dashHidden = Array.isArray(rawDash?.hiddenSections)
    ? rawDash.hiddenSections.filter((id): id is DashboardSectionId => VALID_SECTION_IDS.has(id as DashboardSectionId))
    : base.dashboard.hiddenSections;
  const kpiHidden = Array.isArray(rawDash?.hiddenKpis)
    ? rawDash.hiddenKpis.filter((id): id is DashboardKpiId => VALID_KPI_IDS.has(id as DashboardKpiId))
    : base.dashboard.hiddenKpis;
  const quickActionHrefs = Array.isArray(rawDash?.quickActionHrefs)
    ? rawDash.quickActionHrefs
        .filter((h): h is string => typeof h === "string")
        // "/enroll" was the join flow; Add member (/members/new) is now the one flow.
        .map((h) => (h === "/enroll" ? "/members/new" : h))
    : base.dashboard.quickActionHrefs;

  const rawViews = obj.views && typeof obj.views === "object" ? obj.views : undefined;
  const views = { ...base.views };
  for (const key of Object.keys(base.views) as SectionViewKey[]) {
    const incoming = rawViews?.[key];
    if (incoming && typeof incoming === "object") {
      views[key] = {
        hiddenColumns: Array.isArray(incoming.hiddenColumns)
          ? incoming.hiddenColumns.filter((c): c is string => typeof c === "string")
          : base.views[key].hiddenColumns,
        density: incoming.density === "compact" ? "compact" : "comfortable",
        pageSize:
          incoming.pageSize === 20 || incoming.pageSize === 30 || incoming.pageSize === 50
            ? incoming.pageSize
            : base.views[key].pageSize,
        defaultFilter:
          typeof incoming.defaultFilter === "string" ? incoming.defaultFilter : base.views[key].defaultFilter,
      };
    }
  }

  const rawAlerts = obj.alerts && typeof obj.alerts === "object" ? obj.alerts : undefined;
  const alerts = { ...(base.alerts ?? DEFAULT_ALERT_PREFERENCES) };
  for (const key of Object.keys(DEFAULT_ALERT_PREFERENCES) as AlertKind[]) {
    if (typeof rawAlerts?.[key] === "boolean") alerts[key] = rawAlerts[key];
  }

  return {
    version: 1,
    accentPreset,
    theme: normalizeThemeAppearance(obj.theme, base.theme),
    brandTagline,
    nav: {
      hiddenHrefs: Array.from(new Set(navHidden)),
      pinnedHrefs: Array.from(new Set(navPinned)),
      collapsedGroups: navCollapsed,
      sidebarCollapsed:
        typeof rawNav?.sidebarCollapsed === "boolean" ? rawNav.sidebarCollapsed : Boolean(base.nav.sidebarCollapsed),
      collapsedRails: normalizeFlags(rawNav?.collapsedRails, base.nav.collapsedRails),
    },
    dashboard: {
      sectionOrder: mergedOrder,
      hiddenSections: Array.from(new Set(dashHidden)),
      hiddenKpis: Array.from(new Set(kpiHidden)),
      quickActionHrefs: Array.from(new Set(quickActionHrefs)),
    },
    views,
    alerts,
  };
}

function getStorageKey(branchId: string | null, userId?: string | null): string {
  const mode = isDemoMode() ? "demo" : "server";
  return `forge.workspace.prefs.v1.${mode}.${branchId ?? "default"}.${userId ?? "local"}`;
}

function readStoredPrefs(key: string, fallbackBase: WorkspacePreferences): WorkspacePreferences {
  if (typeof window === "undefined") return fallbackBase;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallbackBase;
    return normalizePreferences(JSON.parse(raw), fallbackBase);
  } catch {
    return fallbackBase;
  }
}

interface MyPreferencesResponse {
  branchId: string;
  userId: string;
  hasPersonalOverride: boolean;
  branchPreferencesJson: string;
  preferencesJson: string;
}

interface CustomizationContextValue {
  prefs: WorkspacePreferences;
  branchDefaults: WorkspacePreferences | null;
  hasPersonalOverride: boolean;
  savingBranchDefaults: boolean;
  updatePrefs: (updater: (prev: WorkspacePreferences) => WorkspacePreferences) => void;
  updateSectionView: (key: SectionViewKey, patch: Partial<SectionViewPreference>) => void;
  resetSectionView: (key: SectionViewKey) => void;
  applyRolePreset: (preset: RolePresetId) => void;
  resetPrefs: () => void;
  saveAsBranchDefaults: () => Promise<void>;
  getSectionView: (key: SectionViewKey) => SectionViewPreference;
}

const CustomizationContext = createContext<CustomizationContextValue | null>(null);

export function CustomizationProvider({ children }: { children: React.ReactNode }) {
  const { authenticated, branchId, user, apiFetch } = useSession();
  const { resolved: resolvedTheme } = useTheme();
  const demo = isDemoMode();

  const [branchDefaultsState, setBranchDefaultsState] = useState<{ key: string; prefs: WorkspacePreferences } | null>(
    null,
  );
  const [hasOverrideState, setHasOverrideState] = useState<{ key: string; val: boolean } | null>(null);
  const [localOverride, setLocalOverride] = useState<{ key: string; prefs: WorkspacePreferences } | null>(null);
  const [savingBranchDefaults, setSavingBranchDefaults] = useState(false);
  const syncTimerRef = useRef<number | null>(null);
  const latestStateRef = useRef<{ key: string; prefs: WorkspacePreferences } | null>(null);

  const storageKey = getStorageKey(demo ? "demo" : branchId, demo ? "demo" : user?.id);
  const branchDefaults =
    branchDefaultsState && branchDefaultsState.key === storageKey ? branchDefaultsState.prefs : null;
  const hasPersonalOverride = Boolean(
    !demo && authenticated && hasOverrideState && hasOverrideState.key === storageKey && hasOverrideState.val,
  );

  useEffect(() => {
    if (demo || !authenticated || !branchId) return;
    let active = true;
    void apiFetch<MyPreferencesResponse>("/api/v1/me/preferences")
      .then(({ data }) => {
        if (!active) return;
        let nextBranchBase = createDefaultPreferences();
        try {
          const parsedBranch = JSON.parse(data.branchPreferencesJson || "{}") as unknown;
          nextBranchBase = normalizePreferences(parsedBranch);
        } catch {
          nextBranchBase = createDefaultPreferences();
        }
        setBranchDefaultsState({ key: storageKey, prefs: nextBranchBase });
        setHasOverrideState({ key: storageKey, val: Boolean(data.hasPersonalOverride) });

        if (data.hasPersonalOverride) {
          try {
            const parsedPersonal = JSON.parse(data.preferencesJson || "{}") as unknown;
            const normalizedPersonal = normalizePreferences(parsedPersonal, nextBranchBase);
            const entry = { key: storageKey, prefs: normalizedPersonal };
            latestStateRef.current = entry;
            setLocalOverride(entry);
            if (typeof window !== "undefined") {
              try {
                window.localStorage.setItem(storageKey, JSON.stringify(normalizedPersonal));
              } catch {
                // Ignore storage quota errors
              }
            }
          } catch {
            // Ignore malformed JSON
          }
        } else {
          const entry = { key: storageKey, prefs: nextBranchBase };
          latestStateRef.current = entry;
          setLocalOverride(entry);
          if (typeof window !== "undefined") {
            try {
              window.localStorage.removeItem(storageKey);
            } catch {
              // Ignore storage quota errors
            }
          }
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, branchId, demo, storageKey]);

  useEffect(() => {
    return () => {
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
    };
  }, [storageKey]);

  // Hydrate client localStorage after mount asynchronously to preserve SSR zero-mismatch
  useEffect(() => {
    if (!demo && (!authenticated || !branchId)) return;
    const base = branchDefaults ?? createDefaultPreferences();
    const timer = window.setTimeout(() => {
      const stored = readStoredPrefs(storageKey, base);
      const entry = { key: storageKey, prefs: stored };
      latestStateRef.current = entry;
      setLocalOverride(entry);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [authenticated, branchDefaults, branchId, demo, storageKey]);

  const effectivePrefs = useMemo(() => {
    if (localOverride && localOverride.key === storageKey) {
      return localOverride.prefs;
    }
    return branchDefaults ?? createDefaultPreferences();
  }, [branchDefaults, localOverride, storageKey]);

  const appearance = effectivePrefs.theme[resolvedTheme];
  const accentPreset = effectivePrefs.accentPreset;
  useEffect(() => {
    const palette = resolveThemeOverrides(accentPreset, resolvedTheme, appearance.colors);
    const root = document.documentElement;
    const properties = Object.entries(palette) as [ThemeColor, string][];
    for (const [color, value] of properties) {
      root.style.setProperty(themeColorProperty(color), value);
    }
    if (appearance.transparency !== undefined) {
      root.style.setProperty("--glass-transparency", `${appearance.transparency}%`);
      root.setAttribute("data-custom-glass-transparency", "");
    }
    return () => {
      for (const [color] of properties) root.style.removeProperty(themeColorProperty(color));
      root.style.removeProperty("--glass-transparency");
      root.removeAttribute("data-custom-glass-transparency");
    };
  }, [accentPreset, appearance, resolvedTheme]);

  const persistServer = useCallback(
    (next: WorkspacePreferences, expectedKey: string) => {
      if (demo || !authenticated || !branchId) return;
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
      syncTimerRef.current = window.setTimeout(() => {
        syncTimerRef.current = null;
        if (latestStateRef.current && latestStateRef.current.key !== expectedKey) return;
        void apiFetch("/api/v1/me/preferences", {
          method: "PUT",
          body: { preferencesJson: JSON.stringify(next) },
        })
          .then(() => {
            setHasOverrideState({ key: expectedKey, val: true });
          })
          .catch(() => {
            // Keep localStorage copy even if network save fails transiently
          });
      }, 150);
    },
    [apiFetch, authenticated, branchId, demo],
  );

  const persistLocal = useCallback(
    (next: WorkspacePreferences) => {
      const entry = { key: storageKey, prefs: next };
      latestStateRef.current = entry;
      setLocalOverride(entry);
      if (typeof window !== "undefined") {
        try {
          window.localStorage.setItem(storageKey, JSON.stringify(next));
        } catch {
          // Ignore storage quota errors
        }
      }
      persistServer(next, storageKey);
    },
    [persistServer, storageKey],
  );

  const updatePrefs = useCallback(
    (updater: (prev: WorkspacePreferences) => WorkspacePreferences) => {
      const refCurrent =
        latestStateRef.current && latestStateRef.current.key === storageKey ? latestStateRef.current.prefs : null;
      const current =
        refCurrent ??
        (localOverride && localOverride.key === storageKey
          ? localOverride.prefs
          : (branchDefaults ?? createDefaultPreferences()));
      const next = normalizePreferences(updater(current), current);
      persistLocal(next);
    },
    [branchDefaults, localOverride, persistLocal, storageKey],
  );

  const updateSectionView = useCallback(
    (key: SectionViewKey, patch: Partial<SectionViewPreference>) => {
      updatePrefs((prev) => ({
        ...prev,
        views: {
          ...prev.views,
          [key]: {
            ...prev.views[key],
            ...patch,
          },
        },
      }));
    },
    [updatePrefs],
  );

  const resetSectionView = useCallback(
    (key: SectionViewKey) => {
      const baseline = branchDefaults ?? createDefaultPreferences();
      updatePrefs((prev) => ({
        ...prev,
        views: {
          ...prev.views,
          [key]: { ...baseline.views[key] },
        },
      }));
    },
    [branchDefaults, updatePrefs],
  );

  const applyRolePreset = useCallback(
    (preset: RolePresetId) => {
      const spec = ROLE_PRESETS[preset];
      if (!spec) return;
      updatePrefs((prev) => spec.apply(prev));
    },
    [updatePrefs],
  );

  const resetPrefs = useCallback(() => {
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    const baseline = branchDefaults ?? createDefaultPreferences();
    const entry = { key: storageKey, prefs: baseline };
    latestStateRef.current = entry;
    setLocalOverride(entry);
    setHasOverrideState({ key: storageKey, val: false });
    if (typeof window !== "undefined") {
      try {
        window.localStorage.removeItem(storageKey);
      } catch {
        // Ignore storage errors
      }
    }
    if (!demo && authenticated && branchId) {
      void apiFetch("/api/v1/me/preferences", { method: "DELETE" }).catch(() => {});
    }
  }, [apiFetch, authenticated, branchDefaults, branchId, demo, storageKey]);

  const saveAsBranchDefaults = useCallback(async () => {
    if (demo || !authenticated || user?.role !== "owner") return;
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    setSavingBranchDefaults(true);
    try {
      const normalized: WorkspacePreferences = {
        ...effectivePrefs,
        brandTagline: effectivePrefs.brandTagline.trim() || "BUSINESS, IN MOTION",
      };
      const json = JSON.stringify(normalized);
      await apiFetch("/api/v1/preferences", {
        method: "PUT",
        body: { preferencesJson: json },
      });
      setBranchDefaultsState({ key: storageKey, prefs: normalized });
      const entry = { key: storageKey, prefs: normalized };
      latestStateRef.current = entry;
      setLocalOverride(entry);
      if (typeof window !== "undefined") {
        try {
          window.localStorage.setItem(storageKey, json);
        } catch {
          // Ignore storage quota errors
        }
      }
    } finally {
      setSavingBranchDefaults(false);
    }
  }, [apiFetch, authenticated, demo, effectivePrefs, storageKey, user?.role]);

  const getSectionView = useCallback((key: SectionViewKey) => effectivePrefs.views[key], [effectivePrefs]);

  const value = useMemo<CustomizationContextValue>(
    () => ({
      prefs: effectivePrefs,
      branchDefaults,
      hasPersonalOverride,
      savingBranchDefaults,
      updatePrefs,
      updateSectionView,
      resetSectionView,
      applyRolePreset,
      resetPrefs,
      saveAsBranchDefaults,
      getSectionView,
    }),
    [
      applyRolePreset,
      branchDefaults,
      effectivePrefs,
      getSectionView,
      hasPersonalOverride,
      resetPrefs,
      resetSectionView,
      saveAsBranchDefaults,
      savingBranchDefaults,
      updatePrefs,
      updateSectionView,
    ],
  );

  return <CustomizationContext.Provider value={value}>{children}</CustomizationContext.Provider>;
}

export function useCustomization(): CustomizationContextValue {
  const ctx = useContext(CustomizationContext);
  if (!ctx) {
    throw new Error("useCustomization must be used inside CustomizationProvider");
  }
  return ctx;
}

/** The customization context when a provider is mounted, else null (screens rendered on their own, as in tests). */
export function useOptionalCustomization(): CustomizationContextValue | null {
  return useContext(CustomizationContext);
}
