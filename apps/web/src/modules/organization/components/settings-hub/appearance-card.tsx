import { RotateCcw } from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { isDemoMode } from "@/shared/config/mode";
import { useSession } from "@/shared/auth/session-context";
import { useTheme } from "@/shared/theme/theme-context";
import { ROLE_PRESETS, useCustomization, type RolePresetId } from "@/shared/customization/preferences";
import type { NavAudience } from "@/shared/navigation";
import { CardHeading, ThemeControls } from "../theme-controls";
import { SidebarMenuEditor } from "./sidebar-menu-editor";

/** Theme, tagline, role presets and the sidebar's modules and pins. */
export function AppearanceCard({
  navAudience,
  isStaff,
  prefSavedMsg,
  setPrefSavedMsg,
  prefSavedErr,
  setPrefSavedErr,
}: {
  navAudience: NavAudience;
  isStaff: boolean;
  prefSavedMsg: string | null;
  setPrefSavedMsg: (message: string | null) => void;
  prefSavedErr: string | null;
  setPrefSavedErr: (message: string | null) => void;
}) {
  const demo = isDemoMode();
  const { user } = useSession();
  const { setMode: setThemeMode } = useTheme();
  const {
    prefs,
    hasPersonalOverride,
    updatePrefs,
    applyRolePreset,
    resetPrefs,
    saveAsBranchDefaults,
    savingBranchDefaults,
  } = useCustomization();

  return (
    <div className="space-y-6">
      <ThemeControls
        status={
          demo ? null : (
            <StatusBadge
              tone={hasPersonalOverride ? "active" : "neutral"}
              label={hasPersonalOverride ? "Synced to account" : "Branch default"}
            />
          )
        }
      />

      <Card className="space-y-6">
        <CardHeading title="Sidebar" text="The line under the Forge name, and which modules the menu shows." />
        <div className="grid items-end gap-4 @2xl:grid-cols-[minmax(0,1fr)_minmax(0,16rem)]">
          <div>
            <label htmlFor="pref-tagline" className="mb-1.5 block text-sm font-semibold">
              Sidebar brand tagline
            </label>
            <input
              id="pref-tagline"
              maxLength={48}
              value={prefs.brandTagline}
              aria-describedby="pref-tagline-hint"
              onChange={(e) =>
                updatePrefs((prev) => ({
                  ...prev,
                  brandTagline: e.target.value,
                }))
              }
              placeholder="BUSINESS, IN MOTION"
              className="field w-full"
            />
            <p id="pref-tagline-hint" className="mt-1.5 text-xs text-[var(--color-text-secondary)]">
              Up to 48 characters. Leave it empty to show no tagline.
            </p>
          </div>
          <div
            aria-hidden="true"
            className="glass-navigation min-h-16 rounded-xl border border-[var(--color-border)] px-4 py-3"
          >
            <p className="font-display text-xl leading-6 font-bold tracking-tight text-[var(--color-text-primary)]">
              forge<span className="text-[var(--color-accent-text)]">.</span>
            </p>
            <p className="mt-0.5 min-h-4 truncate text-[11px] font-medium tracking-wide text-[var(--color-text-secondary)] uppercase">
              {prefs.brandTagline.trim()}
            </p>
          </div>
        </div>
        <SidebarMenuEditor audience={navAudience} />
      </Card>

      {isStaff ? (
        <Card className="space-y-4">
          <CardHeading
            title="Role presets"
            text="One click sets up Gym Desk and the menu for a kind of work. Your theme and tagline stay."
          />
          <div className="grid gap-3 @xl:grid-cols-2">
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
                  className="rounded-xl border border-[var(--color-border)] px-4 py-3 text-left transition-colors hover:border-[var(--color-border-strong)] hover:bg-[var(--color-bg-subtle)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-accent-text)]"
                >
                  <p className="text-sm font-semibold text-[var(--color-text-primary)]">{spec.label}</p>
                  <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">{spec.description}</p>
                </button>
              );
            })}
          </div>
        </Card>
      ) : null}

      <Card className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-64">
          <CardTitle>{!demo && user?.role === "owner" ? "Share or reset" : "Reset"}</CardTitle>
          <p className="mt-1 text-sm text-[var(--color-text-secondary)]">
            {!demo && user?.role === "owner"
              ? "Give this theme, menu and table layout to all branch staff, or go back to the defaults."
              : "Go back to the default theme, menu and table layouts."}
          </p>
          {prefSavedMsg ? (
            <p role="status" className="mt-2 text-sm font-medium text-[var(--color-success-text)]">
              {prefSavedMsg}
            </p>
          ) : null}
          {prefSavedErr ? (
            <p role="alert" className="mt-2 text-sm font-medium text-[var(--color-danger-text)]">
              {prefSavedErr}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setPrefSavedMsg(null);
              setPrefSavedErr(null);
              setThemeMode("dark");
              resetPrefs();
              setPrefSavedMsg("Workspace UI preferences reset to defaults.");
            }}
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            <span>Reset UI defaults</span>
          </Button>
          {!demo && user?.role === "owner" ? (
            <Button
              type="button"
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
          ) : null}
        </div>
      </Card>
    </div>
  );
}
