"use client";

import React, { useCallback, useRef } from "react";
import { cn } from "../lib/utils";
import { useScrollEdges, type ScrollEdges } from "./use-scroll-edges";

/**
 * The frame of every table. While the table fits, its column headings stay in view under the top bar as the page
 * scrolls. When it is wider than its place it scrolls sideways instead, with the cut-off side faded, and can be
 * reached with Tab so the arrow keys scroll it.
 */
export function TableRegion({
  label,
  className,
  children,
}: {
  /** Names the table for screen readers. */
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const onEdges = useCallback((edges: ScrollEdges) => {
    if (edges === "none") ref.current?.removeAttribute("tabindex");
    else ref.current?.setAttribute("tabindex", "0");
  }, []);
  useScrollEdges(ref, onEdges);
  return (
    <div ref={ref} role="region" aria-label={label} className={cn("table-region scroll-fade", className)}>
      {children}
    </div>
  );
}
