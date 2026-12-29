"use client";

import React, { useRef } from "react";
import Link from "next/link";
import { ArrowRight, Bell, SlidersHorizontal } from "lucide-react";
import type { AttentionLine } from "../../api/attention";
import { cn } from "../../lib/utils";
import { SkeletonRows } from "../../ui/skeleton";
import type { useOwnerAlerts } from "../use-owner-alerts";

const DOT = {
  danger: "bg-[var(--color-danger)]",
  warning: "bg-[var(--color-warning)]",
  info: "bg-[var(--color-info)]",
} as const;

const note = "rounded-lg bg-[var(--color-bg-subtle)] px-2.5 py-2 text-[var(--color-text-secondary)]";

/** The bell, in both the desktop and the phone header: how many things need attention, and the list of them. */
export function NotificationMenu({
  open,
  onToggle,
  onClose,
  lines,
  online,
  ownerAlerts,
  isStaff,
  large = false,
}: {
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  lines: readonly AttentionLine[];
  online: boolean;
  ownerAlerts: ReturnType<typeof useOwnerAlerts>;
  isStaff: boolean;
  /** The phone header's 44px round button. */
  large?: boolean;
}) {
  const failed = ownerAlerts.enabled && ownerAlerts.status === "error";
  const waiting = ownerAlerts.enabled && ownerAlerts.status === "loading";
  const button = useRef<HTMLButtonElement>(null);
  return (
    <div
      className="relative"
      onKeyDown={(e) => {
        if (!open || e.key !== "Escape") return;
        onClose();
        button.current?.focus();
      }}
    >
      <button
        ref={button}
        type="button"
        aria-label={
          lines.length > 0
            ? `Notifications: ${lines.length} ${lines.length === 1 ? "needs" : "need"} attention`
            : "Notifications"
        }
        aria-expanded={open}
        onClick={onToggle}
        className={cn(
          "relative inline-flex items-center justify-center text-[var(--color-text-primary)]",
          large
            ? "h-11 w-11 rounded-full border border-[var(--color-border)] bg-[var(--color-bg-surface)]"
            : "h-9 w-9 rounded-lg hover:bg-[var(--color-bg-subtle)]",
        )}
      >
        <Bell className="h-4 w-4" aria-hidden="true" />
        {lines.length > 0 ? (
          <span
            aria-hidden="true"
            className="absolute top-0 right-0 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--color-danger-solid)] px-1 text-[10px] font-bold text-[var(--color-danger-ink)]"
          >
            {lines.length}
          </span>
        ) : null}
      </button>

      {open ? (
        <div
          className={cn(
            "z-50 mt-2 max-h-[calc(100vh-5rem)] overflow-y-auto rounded-2xl border border-[var(--color-border-strong)] glass-popover p-2",
            large ? "fixed inset-x-3 top-14" : "absolute right-0 w-88",
          )}
        >
          <div className="flex items-center justify-between px-2.5 pt-1.5 pb-2">
            <p className="text-sm font-semibold text-[var(--color-text-primary)]">Needs attention</p>
            <span className="text-xs text-[var(--color-text-secondary)]">{online ? "Live" : "Offline"}</span>
          </div>
          <div className="space-y-0.5 text-sm">
            {failed ? (
              <div role="alert" className={cn(note, "flex items-center justify-between gap-2")}>
                <span>Could not load the owner alerts.</span>
                <button
                  type="button"
                  onClick={ownerAlerts.refresh}
                  className="shrink-0 font-semibold text-[var(--color-accent-text)] hover:underline"
                >
                  Try again
                </button>
              </div>
            ) : null}
            {lines.map((line) => (
              <Link
                key={line.id}
                href={line.href}
                onClick={onClose}
                className={cn(
                  "flex min-h-11 items-center gap-3 rounded-xl px-2.5 py-2 transition-colors hover:bg-[var(--color-bg-subtle)]",
                )}
              >
                <span className={cn("h-2 w-2 shrink-0 rounded-full", DOT[line.tone])} aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-[var(--color-text-primary)]">{line.title}</span>
                  <span className="block text-xs text-[var(--color-text-secondary)]">{line.detail}</span>
                </span>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--color-text-secondary)]" aria-hidden="true" />
              </Link>
            ))}
            {lines.length === 0 && waiting ? <SkeletonRows label="alerts" rows={3} /> : null}
            {lines.length === 0 && !waiting && !failed ? (
              isStaff ? (
                <p className={note}>
                  {ownerAlerts.enabled && ownerAlerts.allOff
                    ? "Your owner alerts are switched off."
                    : "All caught up. Nothing needs you right now."}
                </p>
              ) : (
                <Link
                  href="/classes"
                  onClick={onClose}
                  className="block rounded-lg bg-[var(--color-bg-subtle)] px-2.5 py-2 hover:bg-[var(--color-bg-hover)]"
                >
                  View upcoming classes
                </Link>
              )
            ) : null}
          </div>
          {ownerAlerts.enabled ? (
            <Link
              href="/settings/desk#alerts"
              onClick={onClose}
              className="mt-1.5 flex min-h-11 items-center gap-2 border-t border-[var(--color-border)] px-2.5 pt-1.5 text-sm font-medium text-[var(--color-accent-text)] hover:underline"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              Choose which alerts to show
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
