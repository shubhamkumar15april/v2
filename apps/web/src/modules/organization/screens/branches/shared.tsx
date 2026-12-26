"use client";

import React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { PageHeader } from "@/shared/layout/page-header";
import { EditModeSwitch, type EditMode } from "@/shared/ui/edit-mode";
import { cn } from "@/shared/lib/utils";

const TABS = [
  { id: "branches", label: "Branches" },
  { id: "compare", label: "Compare" },
] as const;
export type BranchesTab = (typeof TABS)[number]["id"];

/** The open tab, kept in the address (`?tab=compare`). */
export function useBranchesTab(): BranchesTab {
  return useSearchParams().get("tab") === "compare" ? "compare" : "branches";
}

export function BranchesFrame({
  tab,
  mode,
  children,
}: {
  tab: BranchesTab;
  /** Left out when the viewer can't change branches; the comparison never shows the switch. */
  mode?: EditMode;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  return (
    <div className="space-y-6">
      <PageHeader
        title="Branches"
        subtitle="Add, edit and close branches, choose who works in them, and compare how they are doing."
        actions={mode && tab === "branches" ? <EditModeSwitch mode={mode} /> : null}
      />
      <div
        role="tablist"
        aria-label="Branches"
        className="inline-flex gap-0.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-0.5"
      >
        {TABS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`branches-tab-${id}`}
            aria-selected={tab === id}
            aria-controls="branches-tabpanel"
            onClick={() => router.replace(id === "branches" ? pathname : `${pathname}?tab=${id}`, { scroll: false })}
            className={cn(
              "min-h-10 rounded-md px-3 text-sm font-medium transition-colors sm:min-h-8",
              tab === id
                ? "bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] shadow-sm dark:bg-[var(--color-bg-hover)]"
                : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]",
            )}
          >
            {label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="branches-tabpanel" aria-labelledby={`branches-tab-${tab}`} className="space-y-5">
        {children}
      </div>
    </div>
  );
}
