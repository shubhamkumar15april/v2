"use client";

import React from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { isDemoMode } from "@/shared/config/mode";
import { useDemoStore } from "@/demo/demo-store";
import { useSession } from "@/shared/auth/session-context";
import {
  ALL_DASHBOARD_KPIS,
  ALL_DASHBOARD_SECTIONS,
  ALL_QUICK_ACTIONS,
  ROLE_PRESETS,
  useCustomization,
  type DashboardSectionId,
  type RolePresetId,
} from "@/shared/customization/preferences";

interface DeskLayoutControlsProps {
  showPresets?: boolean;
  onStatusMessage?: (msg: string) => void;
  idPrefix?: string;
}

export function DeskLayoutControls({
  showPresets = true,
  onStatusMessage,
  idPrefix = "desk",
}: DeskLayoutControlsProps) {
  const demo = isDemoMode();
  const { state: demoState } = useDemoStore();
  const { user } = useSession();
  const role = demo ? demoState.activeRole : (user?.role ?? null);
  const isOwnerOrManager = role === "owner" || role === "manager";
  const { prefs, updatePrefs, applyRolePreset } = useCustomization();

  const roleAllowedQuickActions = ALL_QUICK_ACTIONS.filter((a) => {
    if (demo && (a.href === "/members/import" || a.href === "/leads" || a.href === "/accounts" || a.href === "/reports")) {
      return false;
    }
    if (!isOwnerOrManager && (a.href === "/accounts" || a.href === "/reports" || a.href === "/members/import")) {
      return false;
    }
    return true;
  });

  const moveSection = (sectionId: DashboardSectionId, dir: -1 | 1) => {
    updatePrefs((prev) => {
      const list = [...prev.dashboard.sectionOrder];
      const idx = list.indexOf(sectionId);
      const nextIdx = idx + dir;
      if (idx < 0 || nextIdx < 0 || nextIdx >= list.length) return prev;
      const [item] = list.splice(idx, 1);
      list.splice(nextIdx, 0, item!);
      return {
        ...prev,
        dashboard: { ...prev.dashboard, sectionOrder: list },
      };
    });
  };

  return (
    <div className="space-y-5">
      {showPresets ? (
        <div>
          <p className="mb-2 text-xs font-semibold text-[var(--color-text-primary)]">
            One-click role presets
          </p>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {(Object.keys(ROLE_PRESETS) as RolePresetId[]).map((presetKey) => {
              const spec = ROLE_PRESETS[presetKey];
              return (
                <button
                  key={presetKey}
                  type="button"
                  onClick={() => {
                    applyRolePreset(presetKey);
                    onStatusMessage?.(`Applied "${spec.label}" workspace preset.`);
                  }}
                  className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/70 px-3 py-2 text-left transition-colors hover:border-[var(--color-accent)] hover:bg-[var(--color-accent-soft)]/50"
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
        <p className="mb-2 text-xs font-semibold text-[var(--color-text-primary)]">
          Sections &amp; order
        </p>
        <div className="space-y-1.5">
          {prefs.dashboard.sectionOrder.map((sectionId, idx) => {
            const meta = ALL_DASHBOARD_SECTIONS.find((s) => s.id === sectionId);
            if (!meta) return null;
            const visible = !prefs.dashboard.hiddenSections.includes(sectionId);
            return (
              <div
                key={`${idPrefix}-sec-${sectionId}`}
                className="flex items-center justify-between gap-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/70 px-3 py-2 text-xs"
              >
                <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={visible}
                    onChange={(e) => {
                      updatePrefs((prev) => ({
                        ...prev,
                        dashboard: {
                          ...prev.dashboard,
                          hiddenSections: e.target.checked
                            ? prev.dashboard.hiddenSections.filter((s) => s !== sectionId)
                            : Array.from(new Set([...prev.dashboard.hiddenSections, sectionId])),
                        },
                      }));
                    }}
                  />
                  <div className="min-w-0">
                    <p className="font-semibold text-[var(--color-text-primary)]">{meta.label}</p>
                    <p className="text-[11px] leading-snug text-[var(--color-text-secondary)]">
                      {meta.description}
                    </p>
                  </div>
                </label>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    disabled={idx === 0}
                    aria-label={`Move ${meta.label} up`}
                    onClick={() => moveSection(sectionId, -1)}
                    className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-1 text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] disabled:opacity-35"
                  >
                    <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === prefs.dashboard.sectionOrder.length - 1}
                    aria-label={`Move ${meta.label} down`}
                    onClick={() => moveSection(sectionId, 1)}
                    className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-1 text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] disabled:opacity-35"
                  >
                    <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div>
        <p className="mb-2 text-xs font-semibold text-[var(--color-text-primary)]">
          Key metric cards (KPI strip)
        </p>
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {ALL_DASHBOARD_KPIS.map((kpi) => {
            const visible = !prefs.dashboard.hiddenKpis.includes(kpi.id);
            return (
              <label
                key={`${idPrefix}-kpi-${kpi.id}`}
                className="flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2.5 py-1.5 text-xs font-medium text-[var(--color-text-primary)]"
              >
                <input
                  type="checkbox"
                  checked={visible}
                  onChange={(e) => {
                    updatePrefs((prev) => ({
                      ...prev,
                      dashboard: {
                        ...prev.dashboard,
                        hiddenKpis: e.target.checked
                          ? prev.dashboard.hiddenKpis.filter((k) => k !== kpi.id)
                          : Array.from(new Set([...prev.dashboard.hiddenKpis, kpi.id])),
                      },
                    }));
                  }}
                />
                <span className="truncate">{kpi.label}</span>
              </label>
            );
          })}
        </div>
      </div>

      <div>
        <p className="mb-2 text-xs font-semibold text-[var(--color-text-primary)]">
          Quick Actions shortcuts
        </p>
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
          {roleAllowedQuickActions.map((act) => {
            const enabled = prefs.dashboard.quickActionHrefs.includes(act.href);
            return (
              <label
                key={`${idPrefix}-qa-${act.href}`}
                className="flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2.5 py-1.5 text-xs font-medium text-[var(--color-text-primary)]"
              >
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => {
                    updatePrefs((prev) => ({
                      ...prev,
                      dashboard: {
                        ...prev.dashboard,
                        quickActionHrefs: e.target.checked
                          ? Array.from(new Set([...prev.dashboard.quickActionHrefs, act.href]))
                          : prev.dashboard.quickActionHrefs.filter((h) => h !== act.href),
                      },
                    }));
                  }}
                />
                <span className="truncate">{act.label}</span>
              </label>
            );
          })}
        </div>
      </div>
    </div>
  );
}
