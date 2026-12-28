"use client";

import React, { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Check, RotateCcw, SlidersHorizontal, X } from "lucide-react";
import { Button } from "../ui/button";
import { useSession } from "../auth/session-context";
import { isDemoMode } from "../config/mode";
import { createDefaultPreferences, useCustomization, type SectionViewKey } from "../customization/preferences";

export interface CustomColumnOption {
  id: string;
  label: string;
}

export interface CustomFilterOption {
  value: string;
  label: string;
}

export function ViewCustomizer({
  sectionKey,
  title,
  columns = [],
  filterOptions = [],
  pageSizes = [20, 30, 50],
  onApplyFilter,
}: {
  sectionKey: SectionViewKey;
  title: string;
  columns?: CustomColumnOption[];
  filterOptions?: CustomFilterOption[];
  /** Empty for a view that loads a period, not a number of rows. */
  pageSizes?: (20 | 30 | 50)[];
  onApplyFilter?: (nextFilter: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [branchSaveMsg, setBranchSaveMsg] = useState<string | null>(null);
  const [branchSaveErr, setBranchSaveErr] = useState<string | null>(null);
  const { user } = useSession();
  const demo = isDemoMode();
  const { prefs, branchDefaults, updateSectionView, resetSectionView, saveAsBranchDefaults, savingBranchDefaults } =
    useCustomization();

  const view = prefs.views[sectionKey];

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <button
          type="button"
          title="Customize"
          className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3 text-sm font-medium text-[var(--color-text-secondary)] transition-colors hover:border-[var(--color-border-strong)] hover:text-[var(--color-text-primary)] sm:min-h-10"
        >
          <SlidersHorizontal className="h-3.5 w-3.5 " aria-hidden="true" />
          <span className="sr-only sm:not-sr-only">Customize</span>
        </button>
      </Dialog.Trigger>

      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--color-scrim)]/60 backdrop-blur-xs" />
        <Dialog.Content className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100vh-2rem)] w-[min(92vw,28rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-[var(--color-border)] glass-popover p-5">
          <div className="flex items-start justify-between gap-3 border-b border-[var(--color-border)] pb-3">
            <div>
              <Dialog.Title className="font-display text-base font-bold text-[var(--color-text-primary)]">
                Customize {title}
              </Dialog.Title>
              <Dialog.Description className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                Tailor columns, spacing density, page size, and default view.
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close customizer"
                className="rounded-lg p-1.5 text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </Dialog.Close>
          </div>

          <div className="mt-4 space-y-4">
            {columns.length > 0 ? (
              <div>
                <p className="mb-2 text-xs font-semibold text-[var(--color-text-primary)]">
                  Visible columns &amp; fields
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {columns.map((col) => {
                    const visible = !view.hiddenColumns.includes(col.id);
                    return (
                      <label
                        key={col.id}
                        className="flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2.5 py-2 text-xs font-medium text-[var(--color-text-primary)]"
                      >
                        <input
                          type="checkbox"
                          checked={visible}
                          onChange={(e) => {
                            const nextHidden = e.target.checked
                              ? view.hiddenColumns.filter((id) => id !== col.id)
                              : Array.from(new Set([...view.hiddenColumns, col.id]));
                            updateSectionView(sectionKey, { hiddenColumns: nextHidden });
                          }}
                        />
                        <span className="truncate">{col.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ) : null}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <p className="mb-1.5 text-xs font-semibold text-[var(--color-text-primary)]">Row density</p>
                <div className="grid grid-cols-2 gap-1 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-1 text-xs">
                  {(["comfortable", "compact"] as const).map((d) => (
                    <button
                      key={d}
                      type="button"
                      aria-pressed={view.density === d}
                      onClick={() => updateSectionView(sectionKey, { density: d })}
                      className={`rounded-lg py-1.5 font-medium capitalize transition-colors ${
                        view.density === d
                          ? "bg-[var(--color-accent)] text-[var(--color-accent-ink)]"
                          : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
                      }`}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </div>

              {pageSizes.length > 0 ? (
                <div>
                  <label
                    htmlFor={`cust-size-${sectionKey}`}
                    className="mb-1.5 block text-xs font-semibold text-[var(--color-text-primary)]"
                  >
                    Items per load
                  </label>
                  <select
                    id={`cust-size-${sectionKey}`}
                    value={view.pageSize}
                    onChange={(e) =>
                      updateSectionView(sectionKey, { pageSize: Number(e.target.value) as 20 | 30 | 50 })
                    }
                    className="field field-sm w-full font-medium"
                  >
                    {pageSizes.map((sz) => (
                      <option key={sz} value={sz}>
                        {sz} rows
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
            </div>

            {filterOptions.length > 0 ? (
              <div>
                <label
                  htmlFor={`cust-filter-${sectionKey}`}
                  className="mb-1.5 block text-xs font-semibold text-[var(--color-text-primary)]"
                >
                  Default view / filter
                </label>
                <select
                  id={`cust-filter-${sectionKey}`}
                  value={view.defaultFilter}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    updateSectionView(sectionKey, { defaultFilter: nextVal });
                    onApplyFilter?.(nextVal);
                  }}
                  className="field field-sm w-full font-medium"
                >
                  {filterOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            {branchSaveMsg ? (
              <p role="status" className="text-xs font-medium text-[var(--color-success-text)]">
                {branchSaveMsg}
              </p>
            ) : null}
            {branchSaveErr ? (
              <p role="alert" className="text-xs font-medium text-[var(--color-danger-text)]">
                {branchSaveErr}
              </p>
            ) : null}
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border)] pt-3">
            <button
              type="button"
              onClick={() => {
                setBranchSaveMsg(null);
                setBranchSaveErr(null);
                const nextDefault = (branchDefaults ?? createDefaultPreferences()).views[sectionKey].defaultFilter;
                resetSectionView(sectionKey);
                onApplyFilter?.(nextDefault);
              }}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reset section</span>
            </button>

            <div className="flex items-center gap-2">
              {!demo && user?.role === "owner" ? (
                <Button
                  type="button"
                  variant="secondary"
                  loading={savingBranchDefaults}
                  onClick={async () => {
                    setBranchSaveMsg(null);
                    setBranchSaveErr(null);
                    try {
                      await saveAsBranchDefaults();
                      setBranchSaveMsg("Saved as branch default for all staff.");
                    } catch (err) {
                      setBranchSaveErr(err instanceof Error ? err.message : "Failed to save branch default.");
                    }
                  }}
                >
                  Save for branch
                </Button>
              ) : null}
              <Dialog.Close asChild>
                <Button type="button">
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Done</span>
                </Button>
              </Dialog.Close>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
