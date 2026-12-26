import { RotateCcw } from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { isDemoMode } from "@/shared/config/mode";
import { useSession } from "@/shared/auth/session-context";
import {
  ALL_DASHBOARD_SECTIONS,
  DEFAULT_QUICK_ACTION_HREFS,
  useCustomization,
} from "@/shared/customization/preferences";
import { DeskLayoutControls } from "../desk-layout-controls";

/** Which sections, figures and quick actions the Gym desk shows. */
export function DeskLayoutCard({
  deskMsg,
  setDeskMsg,
  deskErr,
  setDeskErr,
}: {
  deskMsg: string | null;
  setDeskMsg: (message: string | null) => void;
  deskErr: string | null;
  setDeskErr: (message: string | null) => void;
}) {
  const demo = isDemoMode();
  const { user } = useSession();
  const { branchDefaults, updatePrefs, saveAsBranchDefaults, savingBranchDefaults } = useCustomization();

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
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
  );
}
