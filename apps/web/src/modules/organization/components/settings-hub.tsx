"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowRight, LayoutGrid, Layers, Palette, Pin, Plus, RotateCcw, SlidersHorizontal } from "lucide-react";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { AccountSecurityPanels } from "@/modules/identity";
import { BiometricSettingsPanel } from "@/modules/biometrics";
import { M5ProvidersPanel } from "@/modules/integrations";
import { MediaLibraryPanel } from "@/modules/media";
import { ThemeControls } from "./theme-controls";
import { DeskLayoutControls } from "./desk-layout-controls";
import { AlertPreferencesCard } from "./alert-preferences-card";
import type { SettingsSectionId } from "../lib/settings-sections";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { getSettings, updateSettings, type BranchSettings } from "../api/settings";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/shared/config/mode";
import { useTheme } from "@/shared/theme/theme-context";
import {
  ALL_DASHBOARD_SECTIONS,
  DEFAULT_QUICK_ACTION_HREFS,
  ROLE_PRESETS,
  useCustomization,
  type RolePresetId,
} from "@/shared/customization/preferences";
import { cn } from "@/shared/lib/utils";
import { RequiredMark } from "@/shared/ui/required-mark";
import { SETTINGS_MENU, SecondaryNav, customizableItems, visibleSections } from "@/shared/navigation";

type SettingsPayload = BranchSettings;

interface BranchPolicyFields {
  maxFreezeDays: number;
  graceDays: number;
  duplicateCheckInMinutes: number;
  renewalWindowDays: number;
  bookingWindowDays: number;
}

/** "team" is only an old address now: it forwards to Staff accounts (docs/architecture/navigation-review.md §5.3). */
type LeafSectionId = Exclude<SettingsSectionId, "all" | "team">;
type ActiveSettingsMode = "hub" | SettingsSectionId;

const SECTION_META: Record<SettingsSectionId, { title: string; subtitle: string; href: string }> = {
  all: {
    title: "All settings, expanded",
    subtitle: "Every workspace and personal control on one page",
    href: "/settings/all",
  },
  branch: {
    title: "Branch & policies",
    subtitle: "Timezone, currency, and attendance, freeze, and booking policies",
    href: "/settings/branch",
  },
  locations: {
    title: "Branches",
    subtitle: "Switch the active branch or add another gym branch",
    href: "/settings/locations",
  },
  desk: {
    title: "Gym desk layout",
    subtitle: "Show, hide, and reorder Gym Desk KPIs, widgets, and Quick Actions",
    href: "/settings/desk",
  },
  appearance: {
    title: "Appearance & menu",
    subtitle: "Theme palette, glass transparency, role presets, and sidebar pins",
    href: "/settings/appearance",
  },
  integrations: {
    title: "Integrations",
    subtitle: "Payment providers, messaging channels, biometric devices, and accounting exports",
    href: "/settings/integrations",
  },
  team: {
    title: "Staff accounts",
    subtitle: "Moved: staff access, imports, audit, privacy and reconciliation each have their own page",
    href: "/settings/team",
  },
  account: {
    title: "Account & security",
    subtitle: "Password rotation, TOTP multi-factor authentication, and active sessions",
    href: "/settings/account",
  },
};

const DEFAULT_POLICIES: BranchPolicyFields = {
  maxFreezeDays: 30,
  graceDays: 0,
  duplicateCheckInMinutes: 60,
  renewalWindowDays: 14,
  bookingWindowDays: 14,
};

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function parsePoliciesJson(raw: string): BranchPolicyFields {
  try {
    const obj = JSON.parse(raw || "{}") as Partial<BranchPolicyFields>;
    return {
      maxFreezeDays: Number.isFinite(obj.maxFreezeDays) ? Number(obj.maxFreezeDays) : DEFAULT_POLICIES.maxFreezeDays,
      graceDays: Number.isFinite(obj.graceDays) ? Number(obj.graceDays) : DEFAULT_POLICIES.graceDays,
      duplicateCheckInMinutes: Number.isFinite(obj.duplicateCheckInMinutes)
        ? Number(obj.duplicateCheckInMinutes)
        : DEFAULT_POLICIES.duplicateCheckInMinutes,
      renewalWindowDays: Number.isFinite(obj.renewalWindowDays)
        ? Number(obj.renewalWindowDays)
        : DEFAULT_POLICIES.renewalWindowDays,
      bookingWindowDays: Number.isFinite(obj.bookingWindowDays)
        ? Number(obj.bookingWindowDays)
        : DEFAULT_POLICIES.bookingWindowDays,
    };
  } catch {
    return { ...DEFAULT_POLICIES };
  }
}

function SettingsHubInner({ initialSection }: { initialSection?: string }) {
  const demo = isDemoMode();
  const { state: demoState } = useDemoStore();
  const searchParams = useSearchParams();
  const {
    user,
    authenticated,
    branchId,
    branches,
    apiFetch,
    refreshSession,
    refreshBranches,
    switchBranch,
    createBranch,
  } = useSession();
  const { setMode: setThemeMode } = useTheme();
  const {
    prefs,
    branchDefaults,
    hasPersonalOverride,
    updatePrefs,
    applyRolePreset,
    resetPrefs,
    saveAsBranchDefaults,
    savingBranchDefaults,
  } = useCustomization();

  const effectiveRole = demo ? demoState.activeRole : (user?.role ?? null);
  const isOwnerOrManager = effectiveRole === "owner" || effectiveRole === "manager";
  const isStaff = effectiveRole === "owner" || effectiveRole === "manager" || effectiveRole === "reception";
  const requestedSection = initialSection ?? searchParams.get("section");

  const validSections = new Set<SettingsSectionId>(
    isOwnerOrManager
      ? ["all", "branch", "locations", "desk", "appearance", "integrations", "team", "account"]
      : isStaff
        ? ["all", "desk", "appearance", "account"]
        : ["all", "appearance", "account"],
  );

  const isRestrictedSection = Boolean(
    requestedSection &&
    ["branch", "locations", "integrations", "team", "desk"].includes(requestedSection) &&
    !validSections.has(requestedSection as SettingsSectionId),
  );

  const activeMode: ActiveSettingsMode =
    requestedSection && validSections.has(requestedSection as SettingsSectionId)
      ? (requestedSection as SettingsSectionId)
      : "hub";

  // Team & compliance left the Settings menu: its old address opens Staff accounts, where those tools now start.
  const router = useRouter();
  const forwardToStaffAccounts = activeMode === "team";
  useEffect(() => {
    if (forwardToStaffAccounts) router.replace("/accounts");
  }, [forwardToStaffAccounts, router]);

  const [data, setData] = useState<SettingsPayload | null>(null);
  const [name, setName] = useState("");
  const [timeZone, setTimeZone] = useState("");
  const [currency, setCurrency] = useState("INR");
  const [defaultCountryCode, setDefaultCountryCode] = useState("");
  const [fyStartMonth, setFyStartMonth] = useState<number>(4);
  const [policies, setPolicies] = useState<BranchPolicyFields>(DEFAULT_POLICIES);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [prefSavedMsg, setPrefSavedMsg] = useState<string | null>(null);
  const [prefSavedErr, setPrefSavedErr] = useState<string | null>(null);
  const [deskMsg, setDeskMsg] = useState<string | null>(null);
  const [deskErr, setDeskErr] = useState<string | null>(null);
  const [settingsQuery, setSettingsQuery] = useState("");

  const [newBranchName, setNewBranchName] = useState("");
  const [newBranchTimeZone, setNewBranchTimeZone] = useState("Asia/Kolkata");
  const [newBranchCurrency, setNewBranchCurrency] = useState("INR");
  const [branchBusy, setBranchBusy] = useState(false);
  const [branchMsg, setBranchMsg] = useState<string | null>(null);
  const [branchErr, setBranchErr] = useState<string | null>(null);

  // GET /settings is Owner/Manager only; other roles see just their personal sections.
  useEffect(() => {
    if (demo || !authenticated || !isOwnerOrManager) return;
    let active = true;
    void getSettings(apiFetch)
      .then((res) => {
        if (!active) return;
        setData(res);
        setName(res.branch.name);
        setTimeZone(res.branch.timeZone);
        setCurrency(res.branch.currency);
        setDefaultCountryCode(res.branch.defaultCountryCode);
        setFyStartMonth(res.branch.financialYearStartMonth);
        setPolicies(parsePoliciesJson(res.policiesJson));
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load settings.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, branchId, demo, isOwnerOrManager]);

  const refreshIntegrationsStatus = useCallback(() => {
    if (demo || !authenticated || !isOwnerOrManager) return;
    void getSettings(apiFetch)
      .then((res) => setData(res))
      .catch(() => {
        // Keep existing connector status visible on transient refresh error.
      });
  }, [apiFetch, authenticated, demo, isOwnerOrManager]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data || savingSettings) return;
    setError(null);
    setSaved(null);
    setSavingSettings(true);
    const clampedPolicies: BranchPolicyFields = {
      graceDays: Math.min(60, Math.max(0, policies.graceDays || 0)),
      maxFreezeDays: Math.min(180, Math.max(0, policies.maxFreezeDays || 0)),
      duplicateCheckInMinutes: Math.min(1440, Math.max(0, policies.duplicateCheckInMinutes || 0)),
      renewalWindowDays: Math.min(90, Math.max(1, policies.renewalWindowDays || 14)),
      bookingWindowDays: Math.min(90, Math.max(1, policies.bookingWindowDays || 14)),
    };
    const finalPoliciesJson = JSON.stringify(clampedPolicies);
    try {
      const refreshed = await updateSettings(apiFetch, data.branch.version, {
        name: name.trim(),
        timeZone: timeZone.trim(),
        currency: currency.trim().toUpperCase(),
        defaultCountryCode: defaultCountryCode.trim(),
        financialYearStartMonth: fyStartMonth,
        policiesJson: finalPoliciesJson,
      });
      setData(refreshed);
      setPolicies(parsePoliciesJson(refreshed.policiesJson));
      await Promise.all([refreshSession(), refreshBranches()]);
      setSaved("Branch settings and policies saved cleanly. Historical attendance dates remain unchanged.");
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to save settings.");
    } finally {
      setSavingSettings(false);
    }
  };

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBranchName.trim()) return;
    setBranchBusy(true);
    setBranchErr(null);
    setBranchMsg(null);
    try {
      const created = await createBranch({
        name: newBranchName.trim(),
        timeZone: newBranchTimeZone.trim() || "Asia/Kolkata",
        currency: newBranchCurrency.trim().toUpperCase() || "INR",
      });
      setNewBranchName("");
      setBranchMsg(`Created "${created.name}".`);
    } catch (err) {
      setBranchErr(err instanceof Error ? err.message : "Failed to create branch.");
    } finally {
      setBranchBusy(false);
    }
  };

  const sectionSearchIndex: Record<LeafSectionId, string> = {
    branch:
      "branch identity name timezone currency country financial year policy rules freeze grace duplicate check-in renewal booking horizon json",
    locations: "locations branches switch create add gym multi-branch currency",
    desk: "gym desk layout dashboard sections order kpi overview active members attendance revenue outstanding quick actions shortcuts",
    appearance:
      "appearance branding theme color mode dark light system obsidian studio accent palette custom colors hex liquid glass transparency background surface border status tagline add member role presets sidebar modules pins navigation menu reset branch default",
    integrations:
      "integrations payments sms whatsapp email biometric access control accounting xero quickbooks not connected",
    account: "account security password passphrase totp mfa two-factor recovery codes sign out session",
  };

  const normalizedSearch = settingsQuery.trim().toLowerCase();
  const showSection = (id: LeafSectionId) => {
    if (normalizedSearch) {
      return sectionSearchIndex[id].includes(normalizedSearch);
    }
    return activeMode === "all" || activeMode === id;
  };

  const visibleMatchedCount = (
    ["branch", "locations", "desk", "appearance", "integrations", "account"] as const
  ).filter((id) => {
    if (id === "branch" || id === "locations" || id === "integrations") {
      return isOwnerOrManager && showSection(id);
    }
    if (id === "desk") return isStaff && showSection(id);
    return showSection(id);
  }).length;

  const navAudience = { role: effectiveRole, demo };
  const visibleNavItems = customizableItems(navAudience);
  const settingsDecorations: Record<string, { description?: string; badge?: string }> = {
    branch: data ? { description: `${data.branch.name} · ${data.branch.currency}` } : {},
    locations:
      !demo && branches.length > 1
        ? { description: `${branches.length} accessible locations`, badge: String(branches.length) }
        : {},
  };

  // The hub's cards are the rail's sections (nav-config.ts), less the Overview entry the hub itself is.
  const railItems = visibleSections(SETTINGS_MENU, "/settings", navAudience)
    .filter((section) => section.title !== "Overview")
    .map((section) => ({
      group: section.title,
      items: section.items.map((item) => ({
        id: item.id as LeafSectionId,
        label: item.label,
        description: settingsDecorations[item.id]?.description ?? item.description ?? "",
        badge: settingsDecorations[item.id]?.badge,
        icon: item.icon,
      })),
    }));

  const headerMeta =
    activeMode === "hub"
      ? {
          title: "Settings",
          subtitle: "Organized directory of workspace policies, appearance, integrations, and security",
        }
      : SECTION_META[activeMode];

  return (
    <div className="space-y-6">
      <PageHeader
        title={headerMeta.title}
        subtitle={headerMeta.subtitle}
        backHref={activeMode !== "hub" ? "/settings" : undefined}
        actions={
          activeMode === "hub" ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setPrefSavedMsg(null);
                  setPrefSavedErr(null);
                  setThemeMode("dark");
                  resetPrefs();
                  setPrefSavedMsg("Workspace UI preferences reset to defaults.");
                }}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Reset UI defaults</span>
              </button>
              <Button asChild variant="secondary" size="sm">
                <Link href="/settings/all">
                  <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Expand all sections</span>
                </Link>
              </Button>
            </div>
          ) : null
        }
      />

      {forwardToStaffAccounts ? (
        <p className="text-sm text-[var(--color-text-secondary)]">Opening Staff accounts…</p>
      ) : null}

      {isRestrictedSection ? (
        <p
          role="alert"
          className="rounded-lg border border-[var(--color-warning)]/40 bg-[var(--color-warning-bg)] p-3 text-sm text-[var(--color-warning-text)]"
        >
          The requested settings section is restricted to authorized roles. Showing available sections for your account
          below.
        </p>
      ) : null}
      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]"
        >
          {error}
        </p>
      ) : null}
      {saved ? (
        <p
          role="status"
          className="rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-3 text-sm text-[var(--color-success-text)]"
        >
          {saved}
        </p>
      ) : null}

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <SecondaryNav
          menu={SETTINGS_MENU}
          basePath="/settings"
          audience={navAudience}
          filterLabel="Filter settings"
          query={settingsQuery}
          onQueryChange={setSettingsQuery}
          onNavigate={() => setSettingsQuery("")}
          decorate={settingsDecorations}
        />

        {/* Main Settings Content Column */}
        <div className="min-w-0 flex-1 space-y-6">
          {/* Organized Overview Hub (when on /settings with no search or section filter) */}
          {activeMode === "hub" && !normalizedSearch ? (
            <>
              <div className="space-y-4">
                {railItems.map((group) => (
                  <Card key={group.group} className="space-y-3">
                    <CardTitle>{group.group}</CardTitle>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {group.items.map((item) => {
                        const Icon = item.icon;
                        return (
                          <Link
                            key={item.id}
                            href={SECTION_META[item.id].href}
                            className="group flex items-center justify-between gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-3.5 transition-colors hover:border-[var(--color-accent)] hover:bg-[var(--color-bg-subtle)]/50"
                          >
                            <div className="flex min-w-0 items-center gap-3">
                              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]">
                                <Icon className="h-4 w-4" aria-hidden="true" />
                              </span>
                              <div className="min-w-0">
                                <p className="text-sm font-semibold text-[var(--color-text-primary)]">{item.label}</p>
                                <p className="truncate text-xs text-[var(--color-text-secondary)]">
                                  {item.description}
                                </p>
                              </div>
                            </div>
                            <ArrowRight
                              className="h-4 w-4 shrink-0 text-[var(--color-text-secondary)] transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--color-accent-text)]"
                              aria-hidden="true"
                            />
                          </Link>
                        );
                      })}
                    </div>
                  </Card>
                ))}
              </div>

              {isOwnerOrManager && !demo && data ? (
                <Card className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <CardTitle>Connector readiness</CardTitle>
                      <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                        Active branch: <strong>{data.branch.name}</strong> ({data.branch.timeZone} ·{" "}
                        {data.branch.currency})
                      </p>
                    </div>
                    <Link
                      href="/settings/integrations"
                      className="text-xs font-semibold text-[var(--color-accent-text)] hover:underline"
                    >
                      Configure integrations →
                    </Link>
                  </div>
                  <ul className="grid gap-2.5 sm:grid-cols-2">
                    {data.integrations.map((item) => (
                      <li
                        key={item.name}
                        className="flex items-center justify-between rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3 py-2.5 text-xs"
                      >
                        <span className="font-medium text-[var(--color-text-primary)]">{item.name}</span>
                        <StatusBadge tone="neutral" label={item.status} />
                      </li>
                    ))}
                  </ul>
                </Card>
              ) : null}
            </>
          ) : null}

          {normalizedSearch && visibleMatchedCount === 0 ? (
            <Card className="space-y-3 py-8 text-center">
              <p className="text-sm font-medium text-[var(--color-text-primary)]">
                No settings match &ldquo;{settingsQuery.trim()}&rdquo;.
              </p>
              <div>
                <Button type="button" variant="secondary" onClick={() => setSettingsQuery("")}>
                  Clear settings filter
                </Button>
              </div>
            </Card>
          ) : null}

          {/* 1. Branch Identity & Operational Policies */}
          {(activeMode !== "hub" || normalizedSearch) && isOwnerOrManager && showSection("branch") ? (
            <Card className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle>Branch identity &amp; operational rules</CardTitle>
                  <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                    Configure timezone, currency, and attendance/renewal policy windows for the active branch.
                  </p>
                </div>
                {data ? <StatusBadge tone="active" label={`v${data.branch.version}`} /> : null}
              </div>

              {demo ? (
                <p className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-xs text-[var(--color-text-secondary)]">
                  Branch timezone, currency, and operational policies are server-managed in Server Mode. Use{" "}
                  <Link
                    href="/settings/appearance"
                    className="font-semibold text-[var(--color-accent-text)] hover:underline"
                  >
                    Appearance &amp; Menu
                  </Link>{" "}
                  to customize your workspace in Demo Mode.
                </p>
              ) : !data && !error ? (
                <div role="status" className="space-y-3" aria-busy="true" aria-label="Loading branch settings">
                  <div className="h-11 animate-pulse rounded-md bg-[var(--color-bg-subtle)]" />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="h-11 animate-pulse rounded-md bg-[var(--color-bg-subtle)]" />
                    <div className="h-11 animate-pulse rounded-md bg-[var(--color-bg-subtle)]" />
                  </div>
                  <div className="h-36 animate-pulse rounded-xl bg-[var(--color-bg-subtle)]" />
                </div>
              ) : (
                <form onSubmit={handleSave} className="space-y-4">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                      <label htmlFor="set-name" className="mb-1 block text-xs font-medium">
                        Branch name
                      </label>
                      <input
                        id="set-name"
                        required
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        disabled={user?.role !== "owner"}
                        className="min-h-11 w-full rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor="set-tz" className="mb-1 block text-xs font-medium">
                        IANA time zone
                      </label>
                      <input
                        id="set-tz"
                        value={timeZone}
                        onChange={(e) => setTimeZone(e.target.value)}
                        disabled={user?.role !== "owner"}
                        className="min-h-11 w-full rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor="set-cc" className="mb-1 block text-xs font-medium">
                        Default country code
                      </label>
                      <input
                        id="set-cc"
                        value={defaultCountryCode}
                        onChange={(e) => setDefaultCountryCode(e.target.value)}
                        disabled={user?.role !== "owner"}
                        className="min-h-11 w-full rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor="set-curr" className="mb-1 block text-xs font-medium">
                        Currency (3-letter ISO)
                      </label>
                      <input
                        id="set-curr"
                        maxLength={3}
                        value={currency}
                        onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                        disabled={user?.role !== "owner"}
                        className="min-h-11 w-full rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 py-2 font-mono text-sm uppercase"
                      />
                    </div>
                    <div>
                      <label htmlFor="set-fy" className="mb-1 block text-xs font-medium">
                        Financial year start month
                      </label>
                      <select
                        id="set-fy"
                        value={fyStartMonth}
                        onChange={(e) => setFyStartMonth(Number(e.target.value))}
                        disabled={user?.role !== "owner"}
                        className="min-h-11 w-full rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 py-2 text-sm"
                      >
                        {MONTHS.map((m, idx) => (
                          <option key={m} value={idx + 1}>
                            {idx + 1} — {m}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="space-y-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/70 p-3.5">
                    <p className="text-xs font-semibold text-[var(--color-text-primary)]">Gym Policy Rules</p>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label htmlFor="pol-grace" className="mb-1 block text-xs text-[var(--color-text-secondary)]">
                          Membership grace days
                        </label>
                        <input
                          id="pol-grace"
                          type="number"
                          min={0}
                          max={60}
                          value={policies.graceDays}
                          disabled={user?.role !== "owner"}
                          onChange={(e) => {
                            setPolicies((p) => ({ ...p, graceDays: Math.max(0, Number(e.target.value) || 0) }));
                          }}
                          className="min-h-10 w-full rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-sm tabular-nums"
                        />
                      </div>
                      <div>
                        <label htmlFor="pol-freeze" className="mb-1 block text-xs text-[var(--color-text-secondary)]">
                          Max freeze days / cycle
                        </label>
                        <input
                          id="pol-freeze"
                          type="number"
                          min={0}
                          max={180}
                          value={policies.maxFreezeDays}
                          disabled={user?.role !== "owner"}
                          onChange={(e) => {
                            setPolicies((p) => ({ ...p, maxFreezeDays: Math.max(0, Number(e.target.value) || 0) }));
                          }}
                          className="min-h-10 w-full rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-sm tabular-nums"
                        />
                      </div>
                      <div>
                        <label htmlFor="pol-dup" className="mb-1 block text-xs text-[var(--color-text-secondary)]">
                          Duplicate check-in cooldown (min)
                        </label>
                        <input
                          id="pol-dup"
                          type="number"
                          min={0}
                          max={1440}
                          value={policies.duplicateCheckInMinutes}
                          disabled={user?.role !== "owner"}
                          onChange={(e) => {
                            setPolicies((p) => ({
                              ...p,
                              duplicateCheckInMinutes: Math.max(0, Number(e.target.value) || 0),
                            }));
                          }}
                          className="min-h-10 w-full rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-sm tabular-nums"
                        />
                      </div>
                      <div>
                        <label htmlFor="pol-renew" className="mb-1 block text-xs text-[var(--color-text-secondary)]">
                          Default renewal window (days)
                        </label>
                        <input
                          id="pol-renew"
                          type="number"
                          min={1}
                          max={90}
                          value={policies.renewalWindowDays === 0 ? "" : policies.renewalWindowDays}
                          disabled={user?.role !== "owner"}
                          onChange={(e) => {
                            const raw = e.target.value;
                            setPolicies((p) => ({
                              ...p,
                              renewalWindowDays: raw === "" ? 0 : Math.min(90, Math.max(0, Number(raw) || 0)),
                            }));
                          }}
                          onBlur={() =>
                            setPolicies((p) => ({
                              ...p,
                              renewalWindowDays: Math.min(90, Math.max(1, p.renewalWindowDays || 14)),
                            }))
                          }
                          className="min-h-10 w-full rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-sm tabular-nums"
                        />
                      </div>
                      <div>
                        <label htmlFor="pol-book" className="mb-1 block text-xs text-[var(--color-text-secondary)]">
                          Class booking horizon (days)
                        </label>
                        <input
                          id="pol-book"
                          type="number"
                          min={1}
                          max={90}
                          value={policies.bookingWindowDays === 0 ? "" : policies.bookingWindowDays}
                          disabled={user?.role !== "owner"}
                          onChange={(e) => {
                            const raw = e.target.value;
                            setPolicies((p) => ({
                              ...p,
                              bookingWindowDays: raw === "" ? 0 : Math.min(90, Math.max(0, Number(raw) || 0)),
                            }));
                          }}
                          onBlur={() =>
                            setPolicies((p) => ({
                              ...p,
                              bookingWindowDays: Math.min(90, Math.max(1, p.bookingWindowDays || 14)),
                            }))
                          }
                          className="min-h-10 w-full rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-sm tabular-nums"
                        />
                      </div>
                    </div>
                  </div>

                  {user?.role === "owner" ? (
                    <Button type="submit" loading={savingSettings}>
                      Save branch settings &amp; policies
                    </Button>
                  ) : (
                    <p className="text-xs text-[var(--color-text-secondary)]">
                      Only Owners can modify branch settings.
                    </p>
                  )}
                </form>
              )}
            </Card>
          ) : null}

          {/* 2. Gym Locations & Multi-Branch Management */}
          {(activeMode !== "hub" || normalizedSearch) && isOwnerOrManager && showSection("locations") ? (
            <Card className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle>Your branches</CardTitle>
                  <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                    Switch the active branch or add another gym branch. Assign staff access under{" "}
                    <Link href="/accounts" className="font-semibold text-[var(--color-accent-text)] hover:underline">
                      Staff accounts
                    </Link>
                    .
                  </p>
                </div>
                {!demo ? <StatusBadge tone="neutral" label={`${branches.length || 1} total`} /> : null}
              </div>

              {branchMsg ? (
                <p
                  role="status"
                  className="rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-2.5 text-xs text-[var(--color-success-text)]"
                >
                  {branchMsg}
                </p>
              ) : null}
              {branchErr ? (
                <p
                  role="alert"
                  className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-2.5 text-xs text-[var(--color-danger-text)]"
                >
                  {branchErr}
                </p>
              ) : null}

              {demo ? (
                <p className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-xs text-[var(--color-text-secondary)]">
                  Multi-branch creation and isolated branch switching run in Server Mode.
                </p>
              ) : (
                <>
                  <div className="space-y-2">
                    {branches.map((b) => (
                      <div
                        key={b.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/70 px-3.5 py-2.5"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-semibold text-[var(--color-text-primary)]">{b.name}</p>
                            {b.isCurrent ? <StatusBadge tone="active" label="Current" /> : null}
                          </div>
                          <p className="mt-0.5 text-xs text-[var(--color-text-secondary)] tabular-nums">
                            {b.activeMembers} active members · {b.staffCount} staff · {b.currency}
                          </p>
                        </div>
                        {!b.isCurrent ? (
                          <Button
                            type="button"
                            variant="secondary"
                            disabled={branchBusy}
                            onClick={async () => {
                              setBranchBusy(true);
                              try {
                                await switchBranch(b.id);
                              } finally {
                                setBranchBusy(false);
                              }
                            }}
                          >
                            Switch to branch
                          </Button>
                        ) : null}
                      </div>
                    ))}
                  </div>

                  {user?.role === "owner" ? (
                    <form
                      onSubmit={handleCreateBranch}
                      className="space-y-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/50 p-3.5"
                    >
                      <p className="text-xs font-semibold text-[var(--color-text-primary)]">Add new branch location</p>
                      <div className="grid gap-3 sm:grid-cols-4">
                        <div className="sm:col-span-2">
                          <label
                            htmlFor="new-loc-name"
                            className="mb-1 block text-xs text-[var(--color-text-secondary)]"
                          >
                            Location name
                            <RequiredMark />
                          </label>
                          <input
                            id="new-loc-name"
                            required
                            placeholder="e.g. Forge Downtown"
                            value={newBranchName}
                            onChange={(e) => setNewBranchName(e.target.value)}
                            className="min-h-10 w-full rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-sm"
                          />
                        </div>
                        <div>
                          <label htmlFor="new-loc-tz" className="mb-1 block text-xs text-[var(--color-text-secondary)]">
                            Time zone
                          </label>
                          <input
                            id="new-loc-tz"
                            value={newBranchTimeZone}
                            onChange={(e) => setNewBranchTimeZone(e.target.value)}
                            className="min-h-10 w-full rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-sm"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="new-loc-curr"
                            className="mb-1 block text-xs text-[var(--color-text-secondary)]"
                          >
                            Currency
                          </label>
                          <input
                            id="new-loc-curr"
                            maxLength={3}
                            value={newBranchCurrency}
                            onChange={(e) => setNewBranchCurrency(e.target.value.toUpperCase())}
                            className="min-h-10 w-full rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 font-mono text-sm uppercase"
                          />
                        </div>
                      </div>
                      <Button type="submit" loading={branchBusy}>
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Create branch</span>
                      </Button>
                    </form>
                  ) : null}
                </>
              )}
            </Card>
          ) : null}

          {(activeMode !== "hub" || normalizedSearch) && isOwnerOrManager && showSection("desk") ? (
            <AlertPreferencesCard />
          ) : null}

          {/* 3. Gym Desk Layout, KPI Cards & Quick Actions */}
          {(activeMode !== "hub" || normalizedSearch) && isStaff && showSection("desk") ? (
            <Card className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <LayoutGrid className="h-4 w-4 text-[var(--color-accent-text)]" aria-hidden="true" />
                  <div>
                    <CardTitle>Gym desk layout &amp; widgets</CardTitle>
                    <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                      Show, hide, and reorder Gym Desk sections, KPI cards, and Quick Action shortcuts.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setDeskMsg(null);
                    setDeskErr(null);
                    const base = branchDefaults?.dashboard ?? {
                      sectionOrder: ALL_DASHBOARD_SECTIONS.map((s) => s.id),
                      hiddenSections: [],
                      hiddenKpis: [],
                      quickActionHrefs: [...DEFAULT_QUICK_ACTION_HREFS],
                    };
                    updatePrefs((prev) => ({ ...prev, dashboard: base }));
                    setDeskMsg("Desk layout reset to branch default.");
                  }}
                  className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Reset desk layout</span>
                </button>
              </div>

              <DeskLayoutControls
                showPresets={false}
                idPrefix="settings-desk"
                onStatusMessage={(msg) => {
                  setDeskErr(null);
                  setDeskMsg(msg);
                }}
              />

              {deskMsg ? (
                <p role="status" className="text-xs font-medium text-[var(--color-success-text)]">
                  {deskMsg}
                </p>
              ) : null}
              {deskErr ? (
                <p role="alert" className="text-xs font-medium text-[var(--color-danger-text)]">
                  {deskErr}
                </p>
              ) : null}

              {!demo && user?.role === "owner" ? (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border)] pt-3">
                  <p className="text-xs text-[var(--color-text-secondary)]">
                    Save current Gym Desk widget order as default for all branch staff.
                  </p>
                  <Button
                    type="button"
                    variant="secondary"
                    loading={savingBranchDefaults}
                    onClick={async () => {
                      setDeskMsg(null);
                      setDeskErr(null);
                      try {
                        await saveAsBranchDefaults();
                        setDeskMsg("Desk layout saved as default for all branch staff.");
                      } catch (err) {
                        setDeskErr(err instanceof Error ? err.message : "Failed to save branch default.");
                      }
                    }}
                  >
                    Save Desk as branch default
                  </Button>
                </div>
              ) : null}
            </Card>
          ) : null}

          {/* 4. Appearance, Branding, Role Presets & Sidebar Menu */}
          {(activeMode !== "hub" || normalizedSearch) && showSection("appearance") ? (
            <Card className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Palette className="h-4 w-4 text-[var(--color-accent-text)]" aria-hidden="true" />
                  <CardTitle>Appearance, branding &amp; sidebar navigation</CardTitle>
                  {!demo ? (
                    <StatusBadge
                      tone={hasPersonalOverride ? "active" : "neutral"}
                      label={hasPersonalOverride ? "Synced to account" : "Branch default"}
                    />
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPrefSavedMsg(null);
                    setPrefSavedErr(null);
                    setThemeMode("dark");
                    resetPrefs();
                    setPrefSavedMsg("Workspace UI preferences reset to defaults.");
                  }}
                  className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Reset UI defaults</span>
                </button>
              </div>

              <ThemeControls />

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label htmlFor="pref-tagline" className="mb-1 block text-xs font-medium">
                    Sidebar brand tagline
                  </label>
                  <input
                    id="pref-tagline"
                    maxLength={48}
                    value={prefs.brandTagline}
                    onChange={(e) =>
                      updatePrefs((prev) => ({
                        ...prev,
                        brandTagline: e.target.value,
                      }))
                    }
                    placeholder="BUSINESS, IN MOTION"
                    className="min-h-11 w-full rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-sm"
                  />
                </div>
              </div>

              {isStaff ? (
                <div>
                  <p className="mb-2 text-xs font-semibold text-[var(--color-text-primary)]">Role workflow presets</p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {(Object.keys(ROLE_PRESETS) as RolePresetId[]).map((presetKey) => {
                      const spec = ROLE_PRESETS[presetKey];
                      return (
                        <button
                          key={presetKey}
                          type="button"
                          onClick={() => {
                            setPrefSavedMsg(null);
                            setPrefSavedErr(null);
                            applyRolePreset(presetKey);
                            setPrefSavedMsg(`Applied "${spec.label}" preset across Gym Desk and navigation.`);
                          }}
                          className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3 py-2.5 text-left transition-colors hover:border-[var(--color-accent)] hover:bg-[var(--color-accent-soft)]/50"
                        >
                          <p className="text-xs font-semibold text-[var(--color-text-primary)]">{spec.label}</p>
                          <p className="mt-0.5 text-[11px] leading-snug text-[var(--color-text-secondary)]">
                            {spec.description}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--color-accent-text)]" aria-hidden="true" />
                    <p className="text-xs font-semibold text-[var(--color-text-primary)]">
                      Sidebar modules &amp; pins (
                      {visibleNavItems.filter(({ item }) => !prefs.nav.hiddenHrefs.includes(item.href)).length} visible,{" "}
                      {prefs.nav.pinnedHrefs.length} pinned)
                    </p>
                  </div>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {visibleNavItems.map(({ item, locked }) => {
                    const visible = !prefs.nav.hiddenHrefs.includes(item.href);
                    const pinned = prefs.nav.pinnedHrefs.includes(item.href);
                    return (
                      <div
                        key={item.href}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 py-2 text-xs"
                      >
                        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 font-medium text-[var(--color-text-primary)]">
                          <input
                            type="checkbox"
                            checked={visible}
                            disabled={locked}
                            onChange={(e) => {
                              if (locked) return;
                              updatePrefs((prev) => ({
                                ...prev,
                                nav: {
                                  ...prev.nav,
                                  hiddenHrefs: e.target.checked
                                    ? prev.nav.hiddenHrefs.filter((h) => h !== item.href)
                                    : Array.from(new Set([...prev.nav.hiddenHrefs, item.href])),
                                },
                              }));
                            }}
                          />
                          <span className="truncate">{item.label}</span>
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            updatePrefs((prev) => ({
                              ...prev,
                              nav: {
                                ...prev.nav,
                                pinnedHrefs: pinned
                                  ? prev.nav.pinnedHrefs.filter((h) => h !== item.href)
                                  : Array.from(new Set([...prev.nav.pinnedHrefs, item.href])),
                              },
                            }));
                          }}
                          aria-pressed={pinned}
                          className={cn(
                            "inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors",
                            pinned
                              ? "border-[var(--color-accent)] bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]"
                              : "border-[var(--color-border)] bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]",
                          )}
                        >
                          <Pin className="h-3 w-3" aria-hidden="true" />
                          <span>{pinned ? "Pinned" : "Pin"}</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              {prefSavedMsg ? (
                <p role="status" className="text-xs font-medium text-[var(--color-success-text)]">
                  {prefSavedMsg}
                </p>
              ) : null}
              {prefSavedErr ? (
                <p role="alert" className="text-xs font-medium text-[var(--color-danger-text)]">
                  {prefSavedErr}
                </p>
              ) : null}

              {!demo && user?.role === "owner" ? (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border)] pt-3">
                  <p className="text-xs text-[var(--color-text-secondary)]">
                    Push current appearance, sidebar modules, and table layouts as defaults for all branch staff.
                  </p>
                  <Button
                    type="button"
                    variant="secondary"
                    loading={savingBranchDefaults}
                    onClick={async () => {
                      setPrefSavedMsg(null);
                      setPrefSavedErr(null);
                      try {
                        await saveAsBranchDefaults();
                        setPrefSavedMsg("Branch UI defaults saved for all staff.");
                      } catch (err) {
                        setPrefSavedErr(err instanceof Error ? err.message : "Failed to save branch defaults.");
                      }
                    }}
                  >
                    Save as branch default
                  </Button>
                </div>
              ) : null}
            </Card>
          ) : null}

          {/* 5. External Integrations */}
          {(activeMode !== "hub" || normalizedSearch) && isOwnerOrManager && showSection("integrations") ? (
            <div className="space-y-4">
              <Card>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle>External integrations</CardTitle>
                    <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                      Manage hardware integrations and inspect gateway readiness. Unconfigured connectors remain
                      disconnected by default.
                    </p>
                  </div>
                </div>
                {demo ? (
                  <p className="text-xs text-[var(--color-text-secondary)]">
                    Connector statuses are monitored live in Server Mode.
                  </p>
                ) : !data && error ? (
                  <p role="alert" className="text-xs text-[var(--color-danger-text)]">
                    {error}
                  </p>
                ) : !data ? (
                  <p className="text-xs text-[var(--color-text-secondary)]">Loading connector statuses...</p>
                ) : (
                  <ul className="grid gap-3 md:grid-cols-2">
                    {data.integrations.map((item) => (
                      <li
                        key={item.name}
                        className="flex items-center justify-between rounded-md border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-3 text-sm"
                      >
                        <span className="font-medium text-[var(--color-text-primary)]">{item.name}</span>
                        <StatusBadge tone={item.status === "Connected" ? "active" : "neutral"} label={item.status} />
                      </li>
                    ))}
                  </ul>
                )}
              </Card>

              <BiometricSettingsPanel onChanged={refreshIntegrationsStatus} />
              <M5ProvidersPanel onChanged={refreshIntegrationsStatus} />
              <MediaLibraryPanel />
            </div>
          ) : null}

          {/* 7. Personal Account, Password & Two-Factor Authentication */}
          {(activeMode !== "hub" || normalizedSearch) && showSection("account") ? <AccountSecurityPanels /> : null}
        </div>
      </div>
    </div>
  );
}

export function SettingsHub({ initialSection }: { initialSection?: string }) {
  return (
    <Suspense fallback={<p className="text-sm text-[var(--color-text-secondary)]">Loading settings...</p>}>
      <SettingsHubInner initialSection={initialSection} />
    </Suspense>
  );
}
