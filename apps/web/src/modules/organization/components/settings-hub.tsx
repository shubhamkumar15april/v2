"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Layers } from "lucide-react";
import { PageHeader } from "@/shared/layout/page-header";
import { Card } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { AccountSecurityPanels, MyAccountPanels } from "@/modules/identity";
import { AlertPreferencesCard } from "./alert-preferences-card";
import type { SettingsSectionId } from "../lib/settings-sections";
import { useSession } from "@/shared/auth/session-context";
import { isDemoMode } from "@/shared/config/mode";
import { SETTINGS_MENU, SecondaryNav, useNavAudience } from "@/shared/navigation";
import { Toast } from "@/shared/ui/toast";
import { PageSkeleton } from "@/shared/ui/skeleton";
import { AppearanceCard } from "./settings-hub/appearance-card";
import { BranchSettingsCard } from "./settings-hub/branch-settings-card";
import { DeskLayoutCard } from "./settings-hub/desk-layout-card";
import { SECTION_META, SECTION_SEARCH_INDEX, type ActiveSettingsMode, type LeafSectionId } from "./settings-hub/model";
import { ResetUiButton } from "./settings-hub/reset-ui-button";
import { SettingsDirectory } from "./settings-hub/settings-directory";
import { useBranchSettingsForm } from "./settings-hub/use-branch-settings-form";

function SettingsHubInner({ initialSection }: { initialSection?: string }) {
  const demo = isDemoMode();
  const searchParams = useSearchParams();
  const { branchName, branchCurrency } = useSession();

  const navAudience = useNavAudience();
  const isOwnerOrManager = navAudience.can("settings.read");
  const isStaff = navAudience.can("desk.view");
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
  // Branches left it too: the header switches branch, and /branches manages them for whoever may.
  const forwardFromBranches = activeMode === "locations";
  const branchesHref = navAudience.can("branches.compare") ? "/branches" : "/settings";
  // Integrations is gone too: payments, messages and devices are each set up where they are used.
  const forwardToHub = requestedSection === "integrations";
  useEffect(() => {
    if (forwardToStaffAccounts) router.replace("/accounts");
    else if (forwardFromBranches) router.replace(branchesHref);
    else if (forwardToHub) router.replace("/settings");
  }, [branchesHref, forwardFromBranches, forwardToHub, forwardToStaffAccounts, router]);

  const [prefSavedMsg, setPrefSavedMsg] = useState<string | null>(null);
  const [prefSavedErr, setPrefSavedErr] = useState<string | null>(null);
  const [deskMsg, setDeskMsg] = useState<string | null>(null);
  const [deskErr, setDeskErr] = useState<string | null>(null);
  const [settingsQuery, setSettingsQuery] = useState("");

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

  const visibleMatchedCount = (["branch", "desk", "appearance", "account"] as const).filter((id) => {
    if (id === "branch") return isOwnerOrManager && showSection(id);
    if (id === "desk") return isStaff && showSection(id);
    return showSection(id);
  }).length;

  const settingsDecorations: Record<string, { description?: string; badge?: string }> = {
    branch: !demo && branchName ? { description: `${branchName} · ${branchCurrency}` } : {},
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
      {forwardFromBranches ? <p className="text-sm text-[var(--color-text-secondary)]">Opening Branches…</p> : null}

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
      <Toast onClose={form.clearSaved}>{saved}</Toast>

      {activeMode === "hub" && !normalizedSearch ? (
        <Toast onClose={() => setPrefSavedMsg(null)}>{prefSavedMsg}</Toast>
      ) : null}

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
            <BranchSettingsCard form={form} />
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
          {(activeMode !== "hub" || normalizedSearch) && showSection("account") ? (
            activeMode === "account" ? (
              <MyAccountPanels />
            ) : (
              <AccountSecurityPanels />
            )
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function SettingsHub({ initialSection }: { initialSection?: string }) {
  return (
    <Suspense fallback={<PageSkeleton label="settings" />}>
      <SettingsHubInner initialSection={initialSection} />
    </Suspense>
  );
}
