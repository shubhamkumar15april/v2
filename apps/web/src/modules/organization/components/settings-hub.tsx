"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Layers } from "lucide-react";
import { PageHeader } from "@/shared/layout/page-header";
import { Card } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { Notice } from "@/shared/ui/notice";
import { AccountSecurityPanels } from "@/modules/identity";
import { AlertPreferencesCard } from "./alert-preferences-card";
import type { SettingsSectionId } from "../lib/settings-sections";
import { useSession } from "@/shared/auth/session-context";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/shared/config/mode";
import { SETTINGS_MENU, SecondaryNav } from "@/shared/navigation";
import { AppearanceCard } from "./settings-hub/appearance-card";
import { BranchSettingsCard } from "./settings-hub/branch-settings-card";
import { DeskLayoutCard } from "./settings-hub/desk-layout-card";
import { LocationsCard } from "./settings-hub/locations-card";
import { SECTION_META, SECTION_SEARCH_INDEX, type ActiveSettingsMode, type LeafSectionId } from "./settings-hub/model";
import { ResetUiButton } from "./settings-hub/reset-ui-button";
import { SettingsDirectory } from "./settings-hub/settings-directory";
import { useBranchSettingsForm } from "./settings-hub/use-branch-settings-form";

function SettingsHubInner({ initialSection }: { initialSection?: string }) {
  const demo = isDemoMode();
  const { state: demoState } = useDemoStore();
  const searchParams = useSearchParams();
  const { user, branches, branchName, branchCurrency } = useSession();

  const effectiveRole = demo ? demoState.activeRole : (user?.role ?? null);
  const isOwnerOrManager = effectiveRole === "owner" || effectiveRole === "manager";
  const isStaff = effectiveRole === "owner" || effectiveRole === "manager" || effectiveRole === "reception";
  const requestedSection = initialSection ?? searchParams.get("section");

  const validSections = new Set<SettingsSectionId>(
    isOwnerOrManager
      ? ["all", "branch", "locations", "desk", "appearance", "team", "account"]
      : isStaff
        ? ["all", "desk", "appearance", "account"]
        : ["all", "appearance", "account"],
  );

  const isRestrictedSection = Boolean(
    requestedSection &&
    ["branch", "locations", "team", "desk"].includes(requestedSection) &&
    !validSections.has(requestedSection as SettingsSectionId),
  );

  const activeMode: ActiveSettingsMode =
    requestedSection && validSections.has(requestedSection as SettingsSectionId)
      ? (requestedSection as SettingsSectionId)
      : "hub";

  // Team & compliance left the Settings menu: its old address opens Staff accounts, where those tools now start.
  const router = useRouter();
  const forwardToStaffAccounts = activeMode === "team";
  // Integrations is gone too: payments, messages and devices are each set up where they are used.
  const forwardToHub = requestedSection === "integrations";
  useEffect(() => {
    if (forwardToStaffAccounts) router.replace("/accounts");
    else if (forwardToHub) router.replace("/settings");
  }, [forwardToHub, forwardToStaffAccounts, router]);

  const [prefSavedMsg, setPrefSavedMsg] = useState<string | null>(null);
  const [prefSavedErr, setPrefSavedErr] = useState<string | null>(null);
  const [deskMsg, setDeskMsg] = useState<string | null>(null);
  const [deskErr, setDeskErr] = useState<string | null>(null);
  const [settingsQuery, setSettingsQuery] = useState("");

  const [branchBusy, setBranchBusy] = useState(false);

  const normalizedSearch = settingsQuery.trim().toLowerCase();
  const showSection = (id: LeafSectionId) => {
    if (normalizedSearch) {
      return SECTION_SEARCH_INDEX[id].includes(normalizedSearch);
    }
    return activeMode === "all" || activeMode === id;
  };

  // The branch form is read only where it is shown; the settings home and the personal sections do not need it.
  const form = useBranchSettingsForm(isOwnerOrManager && showSection("branch"));
  const { error, saved } = form;

  const visibleMatchedCount = (["branch", "locations", "desk", "appearance", "account"] as const).filter((id) => {
    if (id === "branch" || id === "locations") {
      return isOwnerOrManager && showSection(id);
    }
    if (id === "desk") return isStaff && showSection(id);
    return showSection(id);
  }).length;

  const navAudience = { role: effectiveRole };
  const settingsDecorations: Record<string, { description?: string; badge?: string }> = {
    branch: !demo && branchName ? { description: `${branchName} · ${branchCurrency}` } : {},
    locations:
      !demo && branches.length > 1
        ? { description: `${branches.length} branches you can open`, badge: String(branches.length) }
        : {},
  };

  const headerMeta =
    activeMode === "hub"
      ? {
          title: "Settings",
          subtitle: "The branch, your screen and your account",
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
              <ResetUiButton
                size="sm"
                onReset={(message) => {
                  setPrefSavedErr(null);
                  setPrefSavedMsg(message);
                }}
              />
              <Button asChild variant="secondary" size="sm">
                <Link href="/settings/all">
                  <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Show all on one page</span>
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
          className="rounded-lg border border-[var(--color-warning)]/35 bg-[var(--color-warning-bg)] p-3 text-sm text-[var(--color-warning-text)]"
        >
          Your account cannot open that settings page. The ones you can open are below.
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

      {activeMode === "hub" && !normalizedSearch ? <Notice tone="success">{prefSavedMsg}</Notice> : null}

      <div className="space-y-5">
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
        <div className="@container w-full min-w-0 space-y-6">
          {/* Organized Overview Hub (when on /settings with no search or section filter) */}
          {activeMode === "hub" && !normalizedSearch ? (
            <SettingsDirectory navAudience={navAudience} settingsDecorations={settingsDecorations} />
          ) : null}

          {normalizedSearch && visibleMatchedCount === 0 ? (
            <Card className="space-y-4 py-8 text-center">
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
            <BranchSettingsCard form={form} effectiveRole={effectiveRole} />
          ) : null}

          {/* 2. Gym Locations & Multi-Branch Management */}
          {(activeMode !== "hub" || normalizedSearch) && isOwnerOrManager && showSection("locations") ? (
            <LocationsCard branchBusy={branchBusy} setBranchBusy={setBranchBusy} />
          ) : null}

          {(activeMode !== "hub" || normalizedSearch) && isOwnerOrManager && showSection("desk") ? (
            <AlertPreferencesCard />
          ) : null}

          {/* 3. Gym Desk Layout, KPI Cards & Quick Actions */}
          {(activeMode !== "hub" || normalizedSearch) && isStaff && showSection("desk") ? (
            <DeskLayoutCard deskMsg={deskMsg} setDeskMsg={setDeskMsg} deskErr={deskErr} setDeskErr={setDeskErr} />
          ) : null}

          {/* 4. Appearance, Branding, Role Presets & Sidebar Menu */}
          {(activeMode !== "hub" || normalizedSearch) && showSection("appearance") ? (
            <AppearanceCard
              navAudience={navAudience}
              isStaff={isStaff}
              prefSavedMsg={prefSavedMsg}
              setPrefSavedMsg={setPrefSavedMsg}
              prefSavedErr={prefSavedErr}
              setPrefSavedErr={setPrefSavedErr}
            />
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
