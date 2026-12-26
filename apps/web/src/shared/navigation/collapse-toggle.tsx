"use client";

import React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "../lib/utils";

/**
 * The collapse button for the sidebar ("Collapse sidebar"): it names the menu, says
 * whether it is open (`aria-expanded`) and which element it folds (`aria-controls`).
 */
export function CollapseToggle({
  collapsed,
  onToggle,
  name,
  controls,
  className,
}: {
  collapsed: boolean;
  onToggle: () => void;
  /** Lower-case name used in the label, e.g. "sidebar" or "members menu". */
  name: string;
  controls?: string;
  className?: string;
}) {
  const label = `${collapsed ? "Expand" : "Collapse"} ${name}`;
  return (
    <button
      type="button"
      aria-label={label}
      aria-expanded={!collapsed}
      aria-controls={controls}
      title={label}
      onClick={onToggle}
      className={cn(
        "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)]",
        className,
      )}
    >
      {collapsed ? (
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
      ) : (
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
      )}
    </button>
  );
}
